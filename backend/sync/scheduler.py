"""
APScheduler-based job scheduler for periodic sync tasks.

Jobs
----
- **forward_sync** — every 5 minutes, discover + process Closed Won deals
- **reverse_sync** — every 10 minutes, refresh invoice payments from Zoho

The scheduler is started on FastAPI startup and shut down gracefully.
"""

import logging
from apscheduler.schedulers.background import BackgroundScheduler
from apscheduler.events import EVENT_JOB_ERROR, EVENT_JOB_EXECUTED

from backend.clients.hubspot import HubSpotClient
from backend.clients.zoho import ZohoBooksClient
from backend.sync.forward_sync import run_forward_sync
from backend.sync.reverse_sync import run_reverse_sync

logger = logging.getLogger(__name__)

scheduler = BackgroundScheduler(
    job_defaults={
        "coalesce": True,       # skip missed runs, just run once
        "max_instances": 1,     # never overlap
        "misfire_grace_time": 60,
    }
)


def _on_job_event(event):
    """Log scheduler events."""
    if event.exception:
        logger.error("Scheduled job %s FAILED: %s", event.job_id, event.exception)
    else:
        logger.info("Scheduled job %s completed successfully.", event.job_id)


scheduler.add_listener(_on_job_event, EVENT_JOB_EXECUTED | EVENT_JOB_ERROR)


def start_scheduler(hs: HubSpotClient, zb: ZohoBooksClient):
    """Register sync jobs and start the background scheduler."""

    def _forward():
        logger.info("⏰ Running scheduled forward sync…")
        run_forward_sync(hs, zb)

    def _reverse():
        logger.info("⏰ Running scheduled reverse sync…")
        run_reverse_sync(hs, zb)

    scheduler.add_job(
        _forward,
        "interval",
        minutes=5,
        id="forward_sync",
        replace_existing=True,
    )
    scheduler.add_job(
        _reverse,
        "interval",
        minutes=10,
        id="reverse_sync",
        replace_existing=True,
    )

    scheduler.start()
    logger.info("✅ Scheduler started — forward sync every 5 min, reverse sync every 10 min.")


def stop_scheduler():
    """Gracefully shut down the scheduler."""
    if scheduler.running:
        scheduler.shutdown(wait=False)
        logger.info("Scheduler stopped.")
