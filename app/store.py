import hashlib
import json
import sqlite3
from datetime import datetime, time, timedelta
from pathlib import Path

from .automation import AutomationState, RuleState, TemperatureRule
from .models import Schedule, utc_iso


SCHEMA = """
CREATE TABLE IF NOT EXISTS config (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS schedules (
    id INTEGER PRIMARY KEY, spec TEXT NOT NULL, next_at REAL, deleted INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS runs (
    id INTEGER PRIMARY KEY, schedule_id INTEGER NOT NULL REFERENCES schedules(id),
    name TEXT NOT NULL, action TEXT NOT NULL, scheduled_at REAL NOT NULL,
    deadline REAL NOT NULL, interval INTEGER NOT NULL, next_attempt REAL NOT NULL,
    status TEXT NOT NULL, attempts INTEGER NOT NULL DEFAULT 0, reason TEXT,
    UNIQUE(schedule_id, scheduled_at)
);
CREATE INDEX IF NOT EXISTS runs_due ON runs(status, next_attempt);
CREATE INDEX IF NOT EXISTS runs_deadline ON runs(status, deadline);
CREATE TABLE IF NOT EXISTS attempts (
    id INTEGER PRIMARY KEY, run_id INTEGER NOT NULL REFERENCES runs(id),
    number INTEGER NOT NULL, started_at REAL NOT NULL, ended_at REAL,
    status TEXT NOT NULL, reason TEXT, UNIQUE(run_id, number)
);
CREATE TABLE IF NOT EXISTS readings (
    id INTEGER PRIMARY KEY, observed_at REAL NOT NULL, state TEXT, error TEXT
);
CREATE INDEX IF NOT EXISTS readings_observed ON readings(observed_at);
CREATE TABLE IF NOT EXISTS temperature_rules (
    id INTEGER PRIMARY KEY AUTOINCREMENT, spec TEXT NOT NULL, runtime TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS automation_runs (
    id INTEGER PRIMARY KEY, source TEXT NOT NULL, name TEXT NOT NULL, action TEXT NOT NULL,
    details TEXT NOT NULL, started_at REAL NOT NULL, ended_at REAL, status TEXT NOT NULL, reason TEXT
);
"""


class Store:
    def __init__(self, path: Path, imei: str, zone):
        path.parent.mkdir(parents=True, exist_ok=True)
        self.zone = zone
        self.db = sqlite3.connect(path)
        self.db.row_factory = sqlite3.Row
        try:
            self.db.execute("PRAGMA journal_mode=WAL")
            self.db.execute("PRAGMA foreign_keys=ON")
            self.db.executescript(SCHEMA)
            binding = hashlib.sha256(f"{imei}\0{zone.key}".encode()).hexdigest()
            with self.db:
                self.db.execute("INSERT OR IGNORE INTO config VALUES ('binding', ?)", (binding,))
                if self.db.execute("SELECT value FROM config WHERE key='binding'").fetchone()[0] != binding:
                    raise ValueError("数据库已绑定其他设备或时区，请使用新的 AC_DATABASE")
        except BaseException:
            self.db.close()
            raise

    def close(self):
        self.db.close()

    def config_value(self, key):
        row = self.db.execute("SELECT value FROM config WHERE key=?", (key,)).fetchone()
        return row["value"] if row else None

    def _write_config(self, key, value):
        self.db.execute(
            "INSERT INTO config VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value=excluded.value",
            (key, value),
        )

    def rule_entries(self):
        return [(row["id"], TemperatureRule.model_validate_json(row["spec"]), RuleState.model_validate_json(row["runtime"]))
                for row in self.db.execute("SELECT * FROM temperature_rules ORDER BY id")]

    def rules(self):
        return [self.rule_view(rule_id, spec, runtime) for rule_id, spec, runtime in self.rule_entries()]

    @staticmethod
    def rule_view(rule_id, spec, runtime):
        return {"id": rule_id, **spec.model_dump(mode="json"), "samples": runtime.samples,
                "last_trigger": utc_iso(runtime.last_trigger), "latched": runtime.latched}

    def save_rule(self, spec, rule_id=None):
        runtime = RuleState()
        with self.db:
            if rule_id is None:
                rule_id = self.db.execute(
                    "INSERT INTO temperature_rules(spec, runtime) VALUES (?, ?)",
                    (spec.model_dump_json(), runtime.model_dump_json()),
                ).lastrowid
            else:
                changed = self.db.execute(
                    "UPDATE temperature_rules SET spec=?, runtime=? WHERE id=?",
                    (spec.model_dump_json(), runtime.model_dump_json(), rule_id),
                ).rowcount
                if not changed:
                    return None
        return self.rule_view(rule_id, spec, runtime)

    def delete_rule(self, rule_id):
        with self.db:
            return bool(self.db.execute("DELETE FROM temperature_rules WHERE id=?", (rule_id,)).rowcount)

    def save_automation(self, state, rules=(), *, config=None, reset_samples=False, event=None, now=None, skipped=False):
        with self.db:
            self._write_config("automation_state", state.model_dump_json())
            if config is not None:
                self._write_config("automation_settings", config.model_dump_json())
            if reset_samples:
                rules = self.rule_entries()
                for _, _, runtime in rules:
                    runtime.samples = 0
            self.db.executemany(
                "UPDATE temperature_rules SET runtime=? WHERE id=?",
                [(runtime.model_dump_json(), rule_id) for rule_id, _, runtime in rules],
            )
            if event is None:
                return None
            source, name, action, details = event
            return self.db.execute(
                """INSERT INTO automation_runs(source, name, action, details, started_at, ended_at, status, reason)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?)""",
                (source, name, action.model_dump_json(), json.dumps(details), now, now if skipped else None,
                 "skipped" if skipped else "running", "设备已处于目标状态" if skipped else None),
            ).lastrowid

    def finish_automation(self, record, status, reason, state, now):
        with self.db:
            self._write_config("automation_state", state.model_dump_json())
            self.db.execute("UPDATE automation_runs SET status=?, reason=?, ended_at=? WHERE id=?",
                            (status, reason, now, record))

    def schedules(self):
        rows = self.db.execute("SELECT * FROM schedules WHERE deleted=0 ORDER BY id").fetchall()
        return [self.schedule_view(row) for row in rows]

    @staticmethod
    def schedule_view(row):
        return {"id": row["id"], **json.loads(row["spec"]), "next_at": utc_iso(row["next_at"])}

    def save_schedule(self, spec, now, schedule_id=None):
        next_at = spec.next_after(now, self.zone) if spec.enabled else None
        with self.db:
            if schedule_id is None:
                cursor = self.db.execute(
                    "INSERT INTO schedules(spec, next_at) VALUES (?, ?)", (spec.model_dump_json(), next_at)
                )
                schedule_id = cursor.lastrowid
            else:
                cursor = self.db.execute(
                    "UPDATE schedules SET spec=?, next_at=? WHERE id=? AND deleted=0",
                    (spec.model_dump_json(), next_at, schedule_id),
                )
                if not cursor.rowcount:
                    return None
                self.cancel_waiting(schedule_id, "任务已更新")
        return self.schedule_view(self.db.execute("SELECT * FROM schedules WHERE id=?", (schedule_id,)).fetchone())

    def cancel_waiting(self, schedule_id, reason):
        self.db.execute(
            "UPDATE runs SET status='cancelled', reason=? WHERE schedule_id=? AND status='pending'",
            (reason, schedule_id),
        )

    def resume_entitlement(self, resumed_at):
        if self.config_value("entitlement_resumed_at") == str(resumed_at):
            return
        reason = "共享服务开通前的任务已跳过"
        with self.db:
            self.db.execute("BEGIN IMMEDIATE")
            self.db.execute("UPDATE attempts SET status='interrupted', reason=?, ended_at=? WHERE status='running'",
                            (reason, resumed_at))
            self.db.execute("UPDATE runs SET status='cancelled', reason=? WHERE status IN ('pending','running')",
                            (reason,))
            rows = self.db.execute("SELECT * FROM schedules WHERE deleted=0 AND next_at<=?", (resumed_at,)).fetchall()
            for row in rows:
                spec = Schedule.model_validate_json(row["spec"])
                if spec.kind == "once":
                    spec.enabled = False
                self.db.execute("UPDATE schedules SET spec=?, next_at=? WHERE id=?",
                                (spec.model_dump_json(), spec.next_after(resumed_at, self.zone), row["id"]))
            self.db.execute("UPDATE temperature_rules SET runtime=?", (RuleState().model_dump_json(),))
            self._write_config("automation_state", AutomationState().model_dump_json())
            self._write_config("entitlement_resumed_at", str(resumed_at))

    def delete_schedule(self, schedule_id):
        with self.db:
            cursor = self.db.execute(
                "UPDATE schedules SET deleted=1, next_at=NULL WHERE id=? AND deleted=0", (schedule_id,)
            )
            self.cancel_waiting(schedule_id, "任务已删除")
        return bool(cursor.rowcount)

    def enqueue_due(self, now):
        with self.db:
            self.db.execute("BEGIN IMMEDIATE")
            rows = self.db.execute(
                "SELECT * FROM schedules WHERE deleted=0 AND next_at<=? ORDER BY next_at, id", (now,)
            ).fetchall()
            for row in rows:
                spec = Schedule.model_validate_json(row["spec"])
                at = row["next_at"]
                # Record the first missed trigger and resume at the next future slot.
                # If a newer recurring slot is still in its window, enqueue it too.
                times = [at]
                recent = spec.next_after(max(at, now - spec.retry_window - 0.000001), self.zone)
                if recent is not None and recent <= now:
                    times.append(recent)
                for scheduled in times:
                    self.db.execute(
                        """INSERT OR IGNORE INTO runs
                        (schedule_id, name, action, scheduled_at, deadline, interval, next_attempt, status)
                        VALUES (?, ?, ?, ?, ?, ?, ?, 'pending')""",
                        (row["id"], spec.name, spec.action.model_dump_json(), scheduled,
                         scheduled + spec.retry_window, spec.retry_interval, scheduled),
                    )
                if spec.kind == "once":
                    spec.enabled = False
                self.db.execute(
                    "UPDATE schedules SET spec=?, next_at=? WHERE id=?",
                    (spec.model_dump_json(), spec.next_after(now, self.zone), row["id"]),
                )

    def start_attempt(self, now, *, allow_start=True, expired=None):
        with self.db:
            self.db.execute("BEGIN IMMEDIATE")
            if expired is not None:
                expired.extend(row["id"] for row in self.db.execute(
                    "SELECT id FROM runs WHERE status='pending' AND deadline<=?", (now,)
                ))
            self.db.execute(
                """UPDATE runs SET status='failed',
                reason=CASE WHEN reason IS NULL THEN '触发时已错过重试窗口'
                            ELSE '重试窗口已结束 · ' || reason END
                WHERE status='pending' AND deadline<=?""", (now,)
            )
            if not allow_start:
                return None
            row = self.db.execute(
                """SELECT * FROM runs WHERE status='pending' AND next_attempt<=?
                ORDER BY next_attempt, id LIMIT 1""", (now,)
            ).fetchone()
            if row is None:
                return None
            self.db.execute("UPDATE runs SET status='running', attempts=attempts+1 WHERE id=?", (row["id"],))
            self.db.execute(
                "INSERT INTO attempts(run_id, number, started_at, status) VALUES (?, ?, ?, 'running')",
                (row["id"], row["attempts"] + 1, now),
            )
            return row

    def finish_attempt(self, run, now, reason=None):
        next_attempt = now + run["interval"]
        with self.db:
            status = "success"
            summary = reason
            if reason is not None:
                status = "pending"
                if next_attempt >= run["deadline"]:
                    status = "failed"
                    summary = f"重试窗口内无剩余执行机会 · {reason}"
            self.db.execute(
                "UPDATE attempts SET ended_at=?, status=?, reason=? WHERE run_id=? AND number=?",
                (now, "success" if reason is None else "failed", reason, run["id"], run["attempts"] + 1),
            )
            self.db.execute(
                "UPDATE runs SET status=?, next_attempt=?, reason=? WHERE id=?",
                (status, next_attempt, summary, run["id"]),
            )
        return status

    def recover(self, now):
        reason = "上一次尝试在服务退出时中断"
        with self.db:
            self.db.execute(
                "UPDATE attempts SET status='interrupted', reason=?, ended_at=? WHERE status='running'", (reason, now)
            )
            self.db.execute(
                "UPDATE runs SET status='pending', reason=?, next_attempt=? WHERE status='running'", (reason, now)
            )
            self.db.execute(
                "UPDATE automation_runs SET status='interrupted', reason=?, ended_at=? WHERE status='running'",
                (reason, now),
            )

    def add_reading(self, now, state=None, error=None):
        with self.db:
            self.db.execute(
                "INSERT INTO readings(observed_at, state, error) VALUES (?, ?, ?)",
                (now, state.model_dump_json() if state is not None else None, error),
            )

    @staticmethod
    def reading_view(row):
        state = json.loads(row["state"]) if row["state"] else None
        raw = state.get("electric_amount") if state else None
        return {"observed_at": utc_iso(row["observed_at"]), "state": state, "error": row["error"],
                "energy_kwh": raw / 100 if raw is not None and raw >= 0 else None}

    def latest_reading(self, successful=False):
        condition = "WHERE state IS NOT NULL" if successful else ""
        row = self.db.execute(f"SELECT * FROM readings {condition} ORDER BY id DESC LIMIT 1").fetchone()
        return self.reading_view(row) if row else None

    def readings(self, limit):
        return [self.reading_view(row) for row in self.db.execute(
            "SELECT * FROM readings ORDER BY id DESC LIMIT ?", (limit,)
        )]

    def energy(self, now, current):
        local = datetime.fromtimestamp(now, self.zone)
        midnight = datetime.combine(local.date(), time.min, self.zone).timestamp()
        rolling = now - timedelta(hours=24).total_seconds()
        if current is None or current["energy_kwh"] is None:
            return {"current_kwh": None, "today_kwh": None, "last_24h_kwh": None}
        rows = self.db.execute(
            """SELECT json_extract(state, '$.device_timestamp') AS stamp,
                      json_extract(state, '$.electric_amount') AS amount
               FROM readings WHERE observed_at BETWEEN ? AND ? AND state IS NOT NULL
               ORDER BY observed_at, id""", (min(midnight, rolling), now)
        )
        samples = {}
        for stamp, amount in rows:
            if stamp is not None and min(midnight, rolling) <= stamp <= now + 60 and amount is not None and amount >= 0:
                samples[stamp] = amount
        ordered = sorted(samples.items())

        def increment(since):
            values = [amount for stamp, amount in ordered if stamp >= since]
            if len(values) < 2:
                return None
            baseline = values[0]
            for previous, current in zip(values, values[1:]):
                if current < previous:
                    baseline = current
            return round((values[-1] - baseline) / 100, 6)

        return {"current_kwh": current["energy_kwh"], "today_kwh": increment(midnight),
                "last_24h_kwh": increment(rolling)}

    def runs(self, limit):
        rows = self.db.execute("SELECT * FROM runs ORDER BY id DESC LIMIT ?", (limit,)).fetchall()
        return [{
            "id": row["id"], "schedule_id": row["schedule_id"], "name": row["name"],
            "action": json.loads(row["action"]), "scheduled_at": utc_iso(row["scheduled_at"]),
            "deadline": utc_iso(row["deadline"]), "status": row["status"], "reason": row["reason"],
            "next_attempt": utc_iso(row["next_attempt"]) if row["status"] == "pending" else None,
            "attempts": [
                {"number": attempt["number"], "started_at": utc_iso(attempt["started_at"]),
                 "ended_at": utc_iso(attempt["ended_at"]), "status": attempt["status"], "reason": attempt["reason"]}
                for attempt in self.db.execute("SELECT * FROM attempts WHERE run_id=? ORDER BY number", (row["id"],))
            ],
        } for row in rows]

    def activity(self, limit):
        scheduled = [{**run, "source": "schedule", "key": f"schedule-{run['id']}"} for run in self.runs(limit)]
        rows = self.db.execute("SELECT * FROM automation_runs ORDER BY id DESC LIMIT ?", (limit,)).fetchall()
        automated = [{
            "id": row["id"], "key": f"automation-{row['id']}", "source": row["source"], "name": row["name"],
            "action": json.loads(row["action"]), "details": json.loads(row["details"]),
            "scheduled_at": utc_iso(row["started_at"]), "ended_at": utc_iso(row["ended_at"]),
            "status": row["status"], "reason": row["reason"], "attempts": [], "next_attempt": None,
        } for row in rows]
        return sorted(scheduled + automated, key=lambda run: run["scheduled_at"], reverse=True)[:limit]
