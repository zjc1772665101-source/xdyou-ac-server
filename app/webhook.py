import asyncio
import logging
from contextlib import asynccontextmanager

import httpx

from .models import utc_iso

log = logging.getLogger(__name__)


class Webhook:
    def __init__(self):
        self.queue = asyncio.Queue(maxsize=32)

    def enqueue(self, event, outcome, now, record_id=None):
        # The payload accepts only internally generated event data. Exclude names,
        # upstream responses, device data and authentication material.
        payload = {"event": event, "outcome": outcome, "timestamp": utc_iso(now)}
        if record_id is not None:
            payload["record_id"] = record_id
        try:
            self.queue.put_nowait(payload)
        except asyncio.QueueFull:
            log.warning("Webhook 队列已满，略过 %s 通知", event)

    async def deliver(self, client, url):
        while True:
            payload = await self.queue.get()
            try:
                response = await client.post(url, json=payload)
                if not response.is_success:
                    log.warning("Webhook %s 返回 HTTP %d", payload["event"], response.status_code)
            except (httpx.RequestError, httpx.InvalidURL) as exc:
                log.warning("Webhook %s 发送失败 (%s)", payload["event"], type(exc).__name__)
            finally:
                self.queue.task_done()


def disabled(*_args):
    pass


@asynccontextmanager
async def webhook_sender(url, transport=None):
    if url is None:
        yield disabled
        return
    webhook = Webhook()
    async with httpx.AsyncClient(timeout=5, trust_env=False, follow_redirects=False, transport=transport) as client:
        worker = asyncio.create_task(webhook.deliver(client, url))
        try:
            yield webhook.enqueue
        finally:
            worker.cancel()
            await asyncio.gather(worker, return_exceptions=True)
