"""Synthetic data for two companies in every table that carries `organization_id`.

Generic on purpose: it reads the real catalog (columns, foreign keys, CHECK
constraints) of the migrated disposable database and fills one row per table and
company. Text columns hold a marker that names the company, the table and the
column (`ZA7-...` for company A, `ZB7-...` for company B), so any value that
leaks to the other company can be recognised by its text alone. Tables it
cannot fill are reported, never hidden.
"""
from __future__ import annotations

import hashlib
import json
import re
import uuid

import psycopg

ORG = {"A": uuid.UUID("aaaaaaaa-0000-4000-8000-00000000000a"), "B": uuid.UUID("bbbbbbbb-0000-4000-8000-00000000000b")}
# Tables that hold platform data, not clinic data (the export leaves them out too).
SKIP = {"organizations"}
# Values the generic rules cannot guess (a CHECK that relates columns, a format, a status machine).
OVERRIDES: dict[str, dict[str, str]] = {}


def marker(tag: str, table: str, column: str) -> str:
    """`ZA7` or `ZB7` plus five hex digits: short enough for the narrowest CHECK on a text column."""
    return f"Z{tag}7{hashlib.sha1(f'{table}.{column}'.encode()).hexdigest()[:5]}"


def one(db, sql, *args):
    row = db.execute(sql, args or None).fetchone()
    return row[0] if row else None


class Seeder:
    def __init__(self, db: psycopg.Connection):
        self.db = db
        self.tables = [r[0] for r in db.execute(
            """SELECT c.table_name FROM information_schema.columns c
               JOIN information_schema.tables t ON t.table_schema = c.table_schema AND t.table_name = c.table_name AND t.table_type = 'BASE TABLE'
               WHERE c.table_schema = 'public' AND c.column_name = 'organization_id' ORDER BY 1""").fetchall() if r[0] not in SKIP]
        self.columns: dict[str, list[dict]] = {}
        for table in self.tables:
            rows = db.execute(
                """SELECT column_name, data_type, udt_name, is_nullable, column_default, is_generated, is_identity, character_maximum_length
                   FROM information_schema.columns WHERE table_schema = 'public' AND table_name = %s ORDER BY ordinal_position""", (table,)).fetchall()
            self.columns[table] = [dict(zip(("name", "type", "udt", "nullable", "default", "generated", "identity", "maxlen"), r)) for r in rows]
        self.fks: dict[str, dict[str, tuple[str, str]]] = {}
        for table in self.tables:
            found = db.execute(
                """SELECT a.attname, cl2.relname, a2.attname, n2.nspname FROM pg_constraint c
                   JOIN pg_class cl ON cl.oid = c.conrelid JOIN pg_namespace n ON n.oid = cl.relnamespace
                   JOIN pg_class cl2 ON cl2.oid = c.confrelid JOIN pg_namespace n2 ON n2.oid = cl2.relnamespace
                   CROSS JOIN LATERAL unnest(c.conkey, c.confkey) AS k(src, dst)
                   JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = k.src
                   JOIN pg_attribute a2 ON a2.attrelid = c.confrelid AND a2.attnum = k.dst
                   WHERE c.contype = 'f' AND n.nspname = 'public' AND cl.relname = %s """, (table,)).fetchall()
            self.fks[table] = {r[0]: (f"{r[3]}.{r[1]}", r[2]) for r in found}
        self.checks: dict[str, list[str]] = {}
        for table in self.tables:
            self.checks[table] = [r[0] for r in db.execute(
                "SELECT pg_get_constraintdef(c.oid) FROM pg_constraint c WHERE c.contype = 'c' AND c.conrelid = %s::regclass", (f"public.{table}",)).fetchall()]
        self.read_only = {t for t in self.tables if not one(db, "SELECT has_table_privilege('service_role', %s, 'INSERT')", f"public.{t}")}
        self.rows: dict[tuple[str, str], dict[str, str]] = {}  # (table, tag) -> column -> value
        self.users: dict[str, str] = {}
        self.failures: dict[str, str] = {}

    # ---- values -------------------------------------------------------------------
    def literals(self, table: str, column: str) -> list[str]:
        """Allowed literals of a CHECK that names the column (`= ANY (ARRAY[...])` or `IN`)."""
        found: list[str] = []
        for definition in self.checks.get(table, []):
            if not re.search(rf"\b{re.escape(column)}\b", definition):
                continue
            for match in re.finditer(rf"\(?{re.escape(column)}\)?(?:::\w+)? = ANY \(\(?ARRAY\[(.*?)\]", definition):
                found += re.findall(r"'([^']*)'", match.group(1))
            for match in re.finditer(rf"\b{re.escape(column)}\b(?:::\w+)? = '([^']*)'", definition):
                found.append(match.group(1))
        return found

    def value(self, table: str, col: dict, tag: str, attempt: int) -> str | None:
        name, kind, udt = col["name"], col["type"], col["udt"]
        if name == "organization_id":
            return str(ORG[tag])
        if name in OVERRIDES.get(table, {}):
            return OVERRIDES[table][name].replace("{tag}", tag)
        fk = self.fks[table].get(name)
        if fk:
            target, _target_col = fk
            if target == "auth.users":
                return self.users[tag]
            target_table = target.split(".")[1]
            if target_table == "organizations":
                return str(ORG[tag])
            row = self.rows.get((target_table, tag))
            if row is None:
                # A referenced table that carries no organization (a shared table): any row will do.
                if target_table in self.tables:
                    return None
                existing = one(self.db, f"SELECT {_target_col}::text FROM {target} LIMIT 1")
                return existing
            return row[_target_col] if _target_col in row else one(self.db, f"SELECT {_target_col}::text FROM {target} WHERE organization_id = %s LIMIT 1", ORG[tag])
        options = self.literals(table, name)
        if udt == "uuid":
            return str(uuid.uuid4())
        if udt == "_uuid":
            return "{" + str(uuid.uuid4()) + "}"
        if kind in ("integer", "bigint", "smallint"):
            if "minute" in name or "duration" in name:
                return "50"
            return "1" if name in ("sequence", "position") else str(1 + attempt)
        if kind in ("numeric", "double precision", "real"):
            return str(10 + attempt)
        if kind == "boolean":
            return "false" if attempt % 2 == 0 else "true"
        if kind.startswith("timestamp"):
            return "2027-01-15 13:00:00+00" if name in ("ends_at", "end_at", "authorized_at") else "2027-01-15 12:00:00+00"
        if kind == "date":
            return "2027-01-01" if "month" in name else "2027-01-15"
        if kind == "time without time zone":
            return "10:00:00"
        if kind in ("jsonb", "json"):
            shape = " ".join(self.checks.get(table, []))
            if re.search(rf"jsonb_typeof\(\(?{re.escape(name)}\)?(::\w+)?\) = 'array'", shape):
                return json.dumps([marker(tag, table, name)])
            return json.dumps({"m": marker(tag, table, name)})
        if kind == "ARRAY":
            return "{" + (options[0] if options else marker(tag, table, name)) + "}"
        if kind in ("text", "character varying", "character"):
            if options:
                return options[attempt % len(options)]
            if re.fullmatch(r"month|.*_month", name) and kind == "text":
                return "2027-01"
            if name == "kind":
                return "seeded"
            if re.search(r"phone|whatsapp|wa_id", name):
                return f"55119{'9' if tag == 'B' else '8'}{abs(hash(table + name)) % 10**7:07d}"
            if "email" in name:
                return f"{marker(tag, table, name).lower()}@exemplo.com.br"
            if name.endswith("_hash") or name == "code_hash":
                return uuid.uuid4().hex + uuid.uuid4().hex
            if name == "status":
                return "active"
            text = marker(tag, table, name)
            return text[: col["maxlen"]] if col["maxlen"] else text
        return None

    # ---- inserting ----------------------------------------------------------------
    def special(self, table: str, tag: str, values: dict[str, str]) -> None:
        """Rows whose CHECK ties several columns together."""
        if table == "patient_referrals":
            values["id"] = str(uuid.uuid4())
            values["mime_type"] = "application/pdf"
            values["storage_path"] = f"{ORG[tag]}/{values['id']}.pdf"
        if table == "professional_payouts":
            values["status"] = "waiting_invoice"
        if table == "pix_bank_statement_imports":
            values.update(transaction_count="0", credit_count="0", ignored_count="0", invalid_count="0")
        if table == "monthly_pix_receipts" and "extracted_end_to_end_id" in values:
            values["extracted_end_to_end_id"] = f"E{tag}7000000000000"
        if table == "appointment_series":
            values["start_time"] = "10:00"
        if table == "patient_surveys":
            values["token"] = uuid.uuid4().hex
        if table == "pix_bank_statement_imports":
            values["sha256"] = uuid.uuid4().hex + uuid.uuid4().hex
        if table == "professional_payouts":
            values["period_start"] = "2027-01-01"
        if table == "push_subscriptions":
            values["endpoint"] = f"https://push.exemplo.com.br/{tag.lower()}7/{uuid.uuid4().hex}"
        if table == "user_mfa":
            values["secret_sealed"] = f"sealed-{tag}7-" + uuid.uuid4().hex
        if table == "monthly_billing_charges" and "created_via" in values:
            values["created_via"] = "automatic"
            values.pop("created_by", None)
        if table == "clinic_expenses":
            values.pop("paid_on", None)
            values.pop("paid_by", None)
        if table == "organization_subscriptions":
            values["plan_code"] = one(self.db, "SELECT code FROM public.plans ORDER BY code LIMIT 1")
            values["status"] = "active"
        if table == "organization_events":
            values["kind"] = "seeded_event"
        if table == "professional_profiles":
            values["professional_id"] = f"prof{tag.lower()}7"

    def insert(self, table: str, tag: str, attempt: int) -> bool:
        values: dict[str, str] = {}
        for col in self.columns[table]:
            if col["generated"] == "ALWAYS" or col["identity"] == "YES":
                continue
            required = col["nullable"] == "NO" and col["default"] is None
            is_fk = col["name"] in self.fks[table]
            if not required and not is_fk and col["name"] != "organization_id" and col["name"] not in OVERRIDES.get(table, {}):
                # Optional text columns still carry the marker, so a leak of their content is visible.
                if attempt % 2 == 1 or col["type"] not in ("text", "character varying", "jsonb"):
                    continue
            value = self.value(table, col, tag, attempt)
            if value is None:
                if required:
                    return False
                continue
            values[col["name"]] = value
        self.special(table, tag, values)
        columns = ", ".join(f'"{c}"' for c in values)
        placeholders = ", ".join("%s" for _ in values)
        self.db.execute("SAVEPOINT seed")
        try:
            row = self.db.execute(f'INSERT INTO public."{table}" ({columns}) VALUES ({placeholders}) RETURNING row_to_json("{table}")::text', list(values.values())).fetchone()
        except psycopg.Error as error:
            self.db.execute("ROLLBACK TO SAVEPOINT seed")
            self.failures[table] = f"{type(error).__name__}: {str(error).splitlines()[0][:150]}"
            return False
        self.db.execute("RELEASE SAVEPOINT seed")
        self.rows[(table, tag)] = {k: ("" if v is None else str(v)) for k, v in json.loads(row[0]).items()}
        self.failures.pop(table, None)
        return True

    def run(self) -> dict:
        db = self.db
        db.execute("BEGIN")
        for tag, org in ORG.items():
            db.execute("INSERT INTO public.organizations (id, name) VALUES (%s, %s) ON CONFLICT (id) DO NOTHING", (org, f"Clínica {tag} (isolamento)"))
            user = uuid.UUID(f"{tag.lower() * 8}-1111-4111-8111-1111111111{tag.lower()}1".replace("a", "a").replace("b", "b"))
            db.execute("INSERT INTO auth.users (id, email) VALUES (%s, %s) ON CONFLICT (id) DO NOTHING", (user, f"user.{tag.lower()}7@exemplo.com.br"))
            self.users[tag] = str(user)
            # The trigger on auth.users may or may not make a profile; the seeder fills `profiles` itself otherwise.
        # Tenant triggers refuse writes from the owner role: write as the server-side API role does.
        db.execute("SET ROLE service_role")
        for _ in range(8):
            progress = False
            for table in self.tables:
                for tag in ORG:
                    if (table, tag) in self.rows:
                        continue
                    existing = db.execute(f'SELECT row_to_json(t)::text FROM public."{table}" t WHERE organization_id = %s LIMIT 1', (ORG[tag],)).fetchone()
                    if existing:
                        self.rows[(table, tag)] = {k: ("" if v is None else str(v)) for k, v in json.loads(existing[0]).items()}
                        progress = True
                        continue
                    if table in self.read_only:
                        continue
                    if table == "profiles":
                        db.execute("UPDATE public.profiles SET organization_id = %s, role = 'admin', status = 'active' WHERE id = %s", (ORG[tag], self.users[tag]))
                    for attempt in range(4):
                        if self.insert(table, tag, attempt):
                            progress = True
                            break
            if not progress:
                break
        db.execute("RESET ROLE")
        db.execute("COMMIT")
        covered = sorted({t for (t, _tag) in self.rows if all((t, g) in self.rows for g in ORG)})
        missing = sorted(set(self.tables) - set(covered))
        return {"orgs": {k: str(v) for k, v in ORG.items()}, "users": self.users, "tables": self.tables, "covered": covered,
                "read_only": sorted(self.read_only),
                "missing": {t: self.failures.get(t, "dependency not seeded") for t in missing if t not in self.read_only},
                "rows": {f"{t}|{tag}": row for (t, tag), row in self.rows.items()}}
