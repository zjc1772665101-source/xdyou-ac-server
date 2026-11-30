import argparse
import getpass
import hashlib
import hmac
import re
import secrets
import sqlite3
import time

from .config import Settings

USER_COOKIE = "__Host-xdyou_ac_user"
USER_SESSION_SECONDS = 30 * 86400
SECRET_PATTERN = r"[A-Za-z0-9_-]{43}"

SCHEMA = """
CREATE TABLE IF NOT EXISTS users (
    id TEXT PRIMARY KEY, imei TEXT UNIQUE NOT NULL, salt BLOB NOT NULL, password BLOB NOT NULL
);
CREATE TABLE IF NOT EXISTS sessions (
    digest BLOB PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id), expires_at REAL NOT NULL
);
CREATE INDEX IF NOT EXISTS sessions_expiry ON sessions(expires_at);
CREATE TABLE IF NOT EXISTS shared_code (
    id INTEGER PRIMARY KEY CHECK(id=1), digest BLOB NOT NULL, expires_at REAL NOT NULL
);
CREATE TABLE IF NOT EXISTS entitlements (
    user_id TEXT PRIMARY KEY REFERENCES users(id), expires_at REAL NOT NULL, resumed_at REAL NOT NULL
);
CREATE TABLE IF NOT EXISTS enrollment_requests (
    receipt TEXT PRIMARY KEY, imei TEXT NOT NULL, salt BLOB NOT NULL,
    password BLOB NOT NULL, expires_at REAL NOT NULL
);
CREATE INDEX IF NOT EXISTS enrollment_imei ON enrollment_requests(imei);
CREATE TABLE IF NOT EXISTS ip_enrollments (
    ip TEXT NOT NULL, user_id TEXT PRIMARY KEY REFERENCES users(id), enrolled_at REAL NOT NULL
);
CREATE INDEX IF NOT EXISTS ip_enrollments_ip ON ip_enrollments(ip);
"""


def secret_digest(value):
    return hashlib.sha256(value.encode()).digest()


def derive_password(password, salt):
    return hashlib.scrypt(password.encode(), salt=salt, n=2**14, r=8, p=5, dklen=32)


class AccountStore:
    def __init__(self, database):
        self.directory = database.parent / f"{database.stem}-users"
        self.directory.mkdir(parents=True, exist_ok=True, mode=0o700)
        self.db = sqlite3.connect(self.directory / "accounts.sqlite3")
        self.db.row_factory = sqlite3.Row
        try:
            self.db.execute("PRAGMA journal_mode=WAL")
            self.db.execute("PRAGMA foreign_keys=ON")
            self.db.executescript(SCHEMA)
        except BaseException:
            self.db.close()
            raise

    def close(self):
        self.db.close()

    def active_users(self, now):
        return self.db.execute("""SELECT users.id, users.imei
            FROM users JOIN entitlements ON users.id=entitlements.user_id
            WHERE entitlements.expires_at > ? ORDER BY users.id""", (now,)).fetchall()

    def user(self, imei):
        return self.db.execute("SELECT * FROM users WHERE imei = ?", (imei,)).fetchone()

    def entitlement(self, user_id):
        return self.db.execute("SELECT expires_at, resumed_at FROM entitlements WHERE user_id = ?", (user_id,)).fetchone()

    def issue_code(self, now):
        code = secrets.token_urlsafe(32)
        expires_at = now + USER_SESSION_SECONDS
        with self.db:
            created = self.db.execute("INSERT OR IGNORE INTO shared_code VALUES (1, ?, ?)",
                                      (secret_digest(code), expires_at)).rowcount
        return (code, expires_at) if created else None

    def code_deadline(self, code, now):
        row = self.db.execute("SELECT digest, expires_at FROM shared_code WHERE id=1").fetchone()
        if row and row["expires_at"] > now and hmac.compare_digest(row["digest"], secret_digest(code)):
            return row["expires_at"]
        return None

    def request_enrollment(self, imei, salt, password, deadline, now):
        receipt = secrets.token_hex(12)
        with self.db:
            self.db.execute("DELETE FROM enrollment_requests WHERE expires_at <= ?", (now,))
            changed = self.db.execute("""INSERT INTO enrollment_requests
                SELECT ?, ?, ?, ?, ? WHERE (SELECT count(*) FROM enrollment_requests) < 1000
                AND (SELECT count(*) FROM enrollment_requests WHERE imei=?) < 8""",
                (receipt, imei, salt, password, deadline, imei)).rowcount
        return receipt if changed else None

    def approve(self, imei, receipt, now):
        with self.db:
            row = self.db.execute("""DELETE FROM enrollment_requests WHERE receipt=? AND imei=? AND expires_at > ?
                AND NOT EXISTS (SELECT 1 FROM users WHERE imei=?) RETURNING salt, password, expires_at""",
                (receipt, imei, now, imei)).fetchone()
            if not row:
                return False
            user_id = secrets.token_hex(16)
            self.db.execute("INSERT INTO users VALUES (?, ?, ?, ?)", (user_id, imei, row["salt"], row["password"]))
            self.db.execute("INSERT INTO entitlements VALUES (?, ?, ?)", (user_id, row["expires_at"], now))
            self.db.execute("DELETE FROM enrollment_requests WHERE imei=?", (imei,))
        return True

    def grant(self, user_id, deadline, now):
        with self.db:
            self.db.execute("INSERT OR IGNORE INTO entitlements VALUES (?, ?, ?)", (user_id, deadline, now))

    def enroll(self, imei, salt, password, deadline, now, *, ip=None, limit=100, ip_limit=5):
        user_id = secrets.token_hex(16)
        with self.db:
            if self.db.execute("SELECT 1 FROM users WHERE imei = ?", (imei,)).fetchone():
                return "exists", None
            count = self.db.execute("SELECT count(*) FROM users").fetchone()[0]
            if count >= limit:
                return "site_full", None
            if ip is not None:
                ip_count = self.db.execute("SELECT count(*) FROM ip_enrollments WHERE ip = ?", (ip,)).fetchone()[0]
                if ip_count >= ip_limit:
                    return "ip_limit", None
            self.db.execute("INSERT INTO users VALUES (?, ?, ?, ?)", (user_id, imei, salt, password))
            self.db.execute("INSERT INTO entitlements VALUES (?, ?, ?)", (user_id, deadline, now))
            if ip is not None:
                self.db.execute("INSERT INTO ip_enrollments VALUES (?, ?, ?)", (ip, user_id, now))
        return "ok", user_id

    def issue_session(self, user_id, now, deadline):
        value = secrets.token_urlsafe(32)
        with self.db:
            self.db.execute("DELETE FROM sessions WHERE expires_at <= ?", (now,))
            self.db.execute("INSERT INTO sessions VALUES (?, ?, ?)", (secret_digest(value), user_id, deadline))
        return value

    def authenticate(self, value, now):
        if not value or not re.fullmatch(SECRET_PATTERN, value):
            return None
        return self.db.execute("""SELECT users.id, users.imei FROM sessions JOIN users ON sessions.user_id=users.id
            JOIN entitlements ON entitlements.user_id=users.id WHERE sessions.digest=? AND sessions.expires_at > ?
            AND entitlements.expires_at > ?""", (secret_digest(value), now, now)).fetchone()

    def revoke(self, session):
        if session and re.fullmatch(SECRET_PATTERN, session):
            with self.db:
                self.db.execute("DELETE FROM sessions WHERE digest = ?", (secret_digest(session),))


def main():
    parser = argparse.ArgumentParser(description="管理宿舍用户的共享开通码与首次开通申请")
    parser.add_argument("action", choices=("issue", "approve"))
    args = parser.parse_args()
    settings = Settings.from_env()
    store = AccountStore(settings.database)
    try:
        if args.action == "issue":
            issued = store.issue_code(time.time())
            if issued is None:
                parser.error("共享开通码只能签发一次")
            code, _ = issued
            print(code)
        else:
            imei = getpass.getpass("已核验归属的设备 IMEI（不回显）：").strip()
            receipt = input("该住户页面显示的申请编号：").strip()
            if imei == settings.imei or not store.approve(imei, receipt, time.time()):
                parser.error("申请无效、已过期或设备已注册")
            print("已批准，住户可用自选密码登录。")
    finally:
        store.close()


if __name__ == "__main__":
    main()
