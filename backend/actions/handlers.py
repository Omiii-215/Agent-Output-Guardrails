"""Gateway jobs, automated authorization consumers and the case-detail section for actions."""

from __future__ import annotations

import uuid
from typing import Any

from backend.cases import detail
from backend.cases.models import Case, CaseStatus
from backend.domain.money import Money
from backend.errors import Conflict
from backend.persistence.database import TenantSession
from backend.policies import service as policies
from backend.worker import JobContext, registry

from . import execution, proposals, sources
from .models import ACTIVE_PROPOSAL_STATES, ActionProposal, ProposalState


@registry.handler(proposals.PREFLIGHT_JOB)
def preflight(ctx: JobContext) -> None:
    with ctx.fenced() as tx:
        proposals.run_preflight(tx, ctx.job.object_ref, created_by=ctx.actor.subject)


@registry.handler(proposals.AUTO_EXECUTE_JOB)
def auto_execute(ctx: JobContext) -> None:
    """Automatically create and queue an execution intent once preflight auto-authorizes."""
    with ctx.fenced() as tx:
        proposal = tx.find(ActionProposal, ctx.job.object_ref, for_update=True)
        if proposal is None or proposal.state != ProposalState.AUTO_APPROVED:
            return
        try:
            execution.create_intent(
                tx,
                ctx.actor,
                proposal_id=proposal.id,
                provider=ctx.runtime.payments.name,
            )
        except Conflict:
            return


@registry.consumer("evaluation.completed", "actions-auto-authorize")
def auto_propose_on_document_pass(ctx: JobContext) -> None:
    """When a DOCUMENT evaluation passes and policy enables automation, auto-propose payment."""
    if ctx.job.payload.get("kind") != "DOCUMENT":
        return
    with ctx.fenced() as tx:
        case = tx.find(Case, ctx.job.object_ref, for_update=True)
        if case is None or case.module != "invoices" or case.status != CaseStatus.IN_REVIEW:
            return
        if case.outcome != "PASS":
            return
        try:
            policy_doc = policies.document_of(policies.active_policy(tx, proposals.POLICY_CODE))
        except Conflict:
            return
        auto_cfg = policy_doc.automation
        if auto_cfg is None or not auto_cfg.enabled or not auto_cfg.auto_propose_on_pass:
            return
        active = tx.first(
            tx.select(ActionProposal).where(
                ActionProposal.case_id == case.id,
                ActionProposal.state.in_(ACTIVE_PROPOSAL_STATES),
            )
        )
        if active is not None:
            return
        try:
            facts = sources.facts_for(tx, case)
        except Conflict:
            return
        if not facts.beneficiary or facts.beneficiary.get("verification_status") != "VERIFIED":
            return
        if (
            auto_cfg.max_auto_amount_minor is not None
            and facts.expected_amount.minor > auto_cfg.max_auto_amount_minor
        ):
            return
        number = facts.subject.get("number_normalized") or case.title
        try:
            proposals.create_proposal(
                tx,
                ctx.actor,
                proposals.ProposalRequest(
                    case_id=case.id,
                    expected_case_revision=case.revision,
                    action_type="PAYMENT",
                    amount_minor=str(facts.expected_amount.minor),
                    currency=facts.expected_amount.currency,
                    beneficiary_version_id=uuid.UUID(
                        str(facts.beneficiary["beneficiary_version_id"])
                    ),
                    purpose=f"Automated payment for {number}",
                    mode="SIMULATED",
                ),
            )
        except Conflict:
            return


# Proposals awaiting review are re-checked under the new policy; auto-approved proposals turn STALE.
_RECHECK_ON_POLICY = (ProposalState.NEEDS_REVIEW,)


@registry.consumer("policy.published", "actions-policy-rollout")
def policy_rollout(ctx: JobContext) -> None:
    if ctx.job.payload.get("policy_code") != proposals.POLICY_CODE:
        return
    with ctx.fenced() as tx:
        for proposal in tx.scalars(
            tx.select(ActionProposal)
            .where(ActionProposal.state.in_(_RECHECK_ON_POLICY))
            .with_for_update()
        ):
            proposals.requeue_preflight(tx, proposal, "New payment policy published")
        for proposal in tx.scalars(
            tx.select(ActionProposal)
            .where(ActionProposal.state == ProposalState.AUTO_APPROVED)
            .with_for_update()
        ):
            proposals.invalidate(
                tx, proposal, "Payment policy changed; re-propose for automated preflight"
            )
        for listener in _policy_listeners:
            listener(tx)


_policy_listeners: list = []


def on_policy_published(listener):
    _policy_listeners.append(listener)
    return listener


def proposal_view(tx: TenantSession, p: ActionProposal) -> dict[str, Any]:
    evaluation = proposals.latest_action_evaluation(tx, p)
    findings = []
    if evaluation is not None:
        findings = [
            {
                "rule_code": v.finding.rule_code,
                "result": v.finding.result,
                "effect": v.finding.effect,
                "reason_code": v.finding.reason_code,
                "message": v.finding.message,
                "observed": v.finding.observed,
                "expected": v.finding.expected,
            }
            for v in policies.findings_for(tx, evaluation.id)
        ]
    money = Money(p.amount_minor, p.currency)
    view: dict[str, Any] = {
        "id": p.id,
        "state": p.state,
        "state_reason": p.state_reason,
        "mode": p.mode,
        "simulated": p.mode == "SIMULATED",
        "action_type": p.action_type,
        "amount": {**money.to_api(), "formatted": money.format()},
        "digest": p.digest,
        "payload_algorithm": p.payload_algorithm,
        "payload": p.canonical_payload,
        "maker_subject": p.maker_subject,
        "maker_actor_type": p.maker_actor_type,
        "auto_authorized_at": p.auto_authorized_at,
        "preflight_evaluation_id": p.preflight_evaluation_id,
        "revision": p.revision,
        "created_at": p.created_at,
        "preflight": (
            {"evaluation_id": evaluation.id, "outcome": evaluation.outcome, "findings": findings}
            if evaluation
            else None
        ),
        "authorization": {
            "mode": "AUTOMATED_POLICY",
            "state": p.state,
            "authorized_at": p.auto_authorized_at,
            "evaluation_id": p.preflight_evaluation_id,
        },
    }
    for extend in _view_extensions:
        view.update(extend(tx, p))
    return view


_view_extensions: list = []


def extend_view(fn):
    _view_extensions.append(fn)
    return fn


def proposals_section(tx: TenantSession, case: Case) -> detail.DetailSection:
    rows = tx.scalars(
        tx.select(ActionProposal)
        .where(ActionProposal.case_id == case.id)
        .order_by(ActionProposal.created_at.desc())
    )
    return detail.DetailSection(
        data={"proposals": [proposal_view(tx, p) for p in rows]},
        related_ids=[p.id for p in rows],
    )


detail.register("invoices", proposals_section)
