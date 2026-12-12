"""Real-time intake event persistence and per-organization SSE pub/sub broadcaster."""

from __future__ import annotations

import asyncio
import contextlib
import threading
import uuid
from collections import defaultdict
from datetime import datetime
from typing import TYPE_CHECKING, Any

from sqlalchemy import select

from backend.domain.clock import ensure_aware, utcnow

from .models import LiveIntakeEvent

if TYPE_CHECKING:
    from backend.runtime import Runtime


class LiveEventHub:
    """Thread-safe in-process pub/sub hub fanning out live events to SSE subscribers."""

    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._subscribers: dict[
            uuid.UUID, list[tuple[asyncio.AbstractEventLoop, asyncio.Queue]]
        ] = defaultdict(list)

    def subscribe(
        self, organization_id: uuid.UUID, loop: asyncio.AbstractEventLoop
    ) -> asyncio.Queue[dict[str, Any]]:
        queue: asyncio.Queue[dict[str, Any]] = asyncio.Queue(maxsize=100)
        with self._lock:
            self._subscribers[organization_id].append((loop, queue))
        return queue

    def unsubscribe(self, organization_id: uuid.UUID, queue: asyncio.Queue[dict[str, Any]]) -> None:
        with self._lock:
            subs = self._subscribers.get(organization_id)
            if not subs:
                return
            self._subscribers[organization_id] = [(lp, q) for lp, q in subs if q is not queue]
            if not self._subscribers[organization_id]:
                self._subscribers.pop(organization_id, None)

    def publish(self, organization_id: uuid.UUID, event: dict[str, Any]) -> None:
        with self._lock:
            subs = list(self._subscribers.get(organization_id, ()))
        for loop, queue in subs:
            if loop.is_closed():
                continue

            def _put(
                q: asyncio.Queue[dict[str, Any]] = queue, item: dict[str, Any] = event
            ) -> None:
                if q.full():
                    with contextlib.suppress(asyncio.QueueEmpty):
                        q.get_nowait()
                with contextlib.suppress(asyncio.QueueFull):
                    q.put_nowait(item)

            with contextlib.suppress(RuntimeError):
                loop.call_soon_threadsafe(_put)


hub = LiveEventHub()


def event_view(ev: LiveIntakeEvent) -> dict[str, Any]:
    return {
        "id": str(ev.id),
        "source_id": str(ev.source_id) if ev.source_id else None,
        "record_id": str(ev.record_id) if ev.record_id else None,
        "event_type": ev.event_type,
        "channel": ev.channel,
        "title": ev.title,
        "summary": ev.summary,
        "payload": ev.payload or {},
        "created_at": ensure_aware(ev.created_at).isoformat(),
    }


def emit_event(
    rt: Runtime,
    *,
    organization_id: uuid.UUID,
    event_type: str,
    channel: str,
    title: str,
    summary: str = "",
    source_id: uuid.UUID | None = None,
    record_id: uuid.UUID | None = None,
    payload: dict[str, Any] | None = None,
) -> dict[str, Any]:
    """Persist a live intake event in the separated intake DB and broadcast via SSE."""
    now = utcnow()
    with rt.intake_db.session() as session:
        ev = LiveIntakeEvent(
            organization_id=organization_id,
            source_id=source_id,
            record_id=record_id,
            event_type=event_type[:50],
            channel=channel[:40],
            title=title[:240],
            summary=summary[:2000],
            payload=dict(payload or {}),
            created_at=now,
        )
        session.add(ev)
        session.flush()
        view = event_view(ev)
    hub.publish(organization_id, view)
    return view


def list_events(
    rt: Runtime,
    organization_id: uuid.UUID,
    *,
    since: datetime | None = None,
    limit: int = 50,
) -> list[dict[str, Any]]:
    with rt.intake_db.session() as session:
        stmt = select(LiveIntakeEvent).where(LiveIntakeEvent.organization_id == organization_id)
        if since is not None:
            stmt = stmt.where(LiveIntakeEvent.created_at > ensure_aware(since))
        stmt = stmt.order_by(LiveIntakeEvent.created_at.desc()).limit(limit)
        rows = list(session.scalars(stmt).all())
    return [event_view(r) for r in rows]
