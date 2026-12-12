"""Roles and the capabilities they grant.

The demo uses five roles, each with one job:

* finance_operator receives bills (mailbox or upload) and fixes their details;
  it cannot approve a bill or verify bank details.
* manager approves or rejects incoming bills and verifies bank details.
* policy_author writes the rules; org_admin publishes them and manages the team,
  so no single person both writes and publishes a rule.
* auditor reads everything and exports evidence; it changes nothing.

The other roles remain for existing organizations.
"""

from __future__ import annotations

from enum import StrEnum


class Role(StrEnum):
    ORG_ADMIN = "org_admin"
    MANAGER = "manager"
    USER = "user"
    POLICY_AUTHOR = "policy_author"
    POLICY_PUBLISHER = "policy_publisher"
    FINANCE_OPERATOR = "finance_operator"
    COMPLIANCE_REVIEWER = "compliance_reviewer"
    AUDITOR = "auditor"


class Capability(StrEnum):
    INVOICE_STATUS_READ = "invoice.status.read"
    CASE_READ = "case.read"
    CASE_WRITE = "case.write"
    DOCUMENT_UPLOAD = "document.upload"
    EVALUATION_RUN = "evaluation.run"
    FINDING_RESOLVE = "finding.resolve"
    VENDOR_WRITE = "vendor.write"
    BENEFICIARY_VERIFY = "beneficiary.verify"
    PROPOSAL_CREATE = "proposal.create"
    INTENT_CREATE = "intent.create"
    ACTION_HALT = "action.halt"
    RECON_READ = "reconciliation.read"
    RECON_IMPORT = "reconciliation.import"
    RECON_MATCH_APPROVE = "reconciliation.match_approve"
    INTAKE_READ = "intake.read"
    INTAKE_MANAGE = "intake.manage"
    INTAKE_ALLOW = "intake.allow"
    POLICY_READ = "policy.read"
    POLICY_AUTHOR = "policy.author"
    POLICY_PUBLISH = "policy.publish"
    AUDIT_READ = "audit.read"
    AUDIT_EXPORT = "audit.export"
    MEMBER_MANAGE = "member.manage"
    OPERATIONS_READ = "operations.read"


ROLE_CAPABILITIES: dict[Role, frozenset[Capability]] = {
    Role.ORG_ADMIN: frozenset(
        {
            Capability.INVOICE_STATUS_READ,
            Capability.MEMBER_MANAGE,
            Capability.OPERATIONS_READ,
            Capability.ACTION_HALT,
            Capability.POLICY_READ,
            Capability.POLICY_PUBLISH,
        }
    ),
    Role.MANAGER: frozenset(
        {
            Capability.INVOICE_STATUS_READ,
            Capability.CASE_READ,
            Capability.EVALUATION_RUN,
            Capability.FINDING_RESOLVE,
            Capability.BENEFICIARY_VERIFY,
            Capability.PROPOSAL_CREATE,
            Capability.INTENT_CREATE,
            Capability.ACTION_HALT,
            Capability.RECON_READ,
            Capability.RECON_MATCH_APPROVE,
            Capability.INTAKE_READ,
            Capability.INTAKE_MANAGE,
            Capability.INTAKE_ALLOW,
            Capability.AUDIT_READ,
            Capability.AUDIT_EXPORT,
            Capability.OPERATIONS_READ,
        }
    ),
    Role.USER: frozenset(
        {
            Capability.INVOICE_STATUS_READ,
            Capability.CASE_READ,
            Capability.INTAKE_READ,
        }
    ),
    Role.POLICY_AUTHOR: frozenset(
        {
            Capability.INVOICE_STATUS_READ,
            Capability.POLICY_READ,
            Capability.POLICY_AUTHOR,
        }
    ),
    Role.POLICY_PUBLISHER: frozenset(
        {
            Capability.INVOICE_STATUS_READ,
            Capability.POLICY_READ,
            Capability.POLICY_PUBLISH,
        }
    ),
    Role.FINANCE_OPERATOR: frozenset(
        {
            Capability.INVOICE_STATUS_READ,
            Capability.CASE_READ,
            Capability.CASE_WRITE,
            Capability.DOCUMENT_UPLOAD,
            Capability.EVALUATION_RUN,
            Capability.VENDOR_WRITE,
            Capability.PROPOSAL_CREATE,
            Capability.INTENT_CREATE,
            Capability.RECON_READ,
            Capability.RECON_IMPORT,
            Capability.RECON_MATCH_APPROVE,
            Capability.INTAKE_READ,
            Capability.INTAKE_MANAGE,
        }
    ),
    Role.COMPLIANCE_REVIEWER: frozenset(
        {
            Capability.INVOICE_STATUS_READ,
            Capability.CASE_READ,
            Capability.FINDING_RESOLVE,
            Capability.POLICY_READ,
            Capability.AUDIT_READ,
            Capability.INTAKE_READ,
        }
    ),
    Role.AUDITOR: frozenset(
        {
            Capability.INVOICE_STATUS_READ,
            Capability.CASE_READ,
            Capability.RECON_READ,
            Capability.POLICY_READ,
            Capability.AUDIT_READ,
            Capability.AUDIT_EXPORT,
            Capability.INTAKE_READ,
        }
    ),
}

# Scopes a machine actor (collector / automation agent) may hold.
SERVICE_SCOPES: frozenset[Capability] = frozenset(
    {
        Capability.INVOICE_STATUS_READ,
        Capability.CASE_READ,
        Capability.CASE_WRITE,
        Capability.DOCUMENT_UPLOAD,
        Capability.EVALUATION_RUN,
        Capability.PROPOSAL_CREATE,
        Capability.INTENT_CREATE,
        Capability.RECON_READ,
        Capability.RECON_IMPORT,
        Capability.INTAKE_READ,
        Capability.INTAKE_MANAGE,
    }
)


def capabilities_for(roles: list[str]) -> frozenset[Capability]:
    caps: set[Capability] = set()
    for name in roles:
        caps |= ROLE_CAPABILITIES[Role(name)]
    return frozenset(caps)


def validate_roles(roles: list[str]) -> list[str]:
    unknown = [r for r in roles if r not in Role.__members__.values()]
    if unknown:
        raise ValueError(f"Unknown roles: {', '.join(unknown)}")
    return sorted(set(roles))
