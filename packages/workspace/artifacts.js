/** @import { Connection } from "../agentkernel/sqlite.js" */
/** @import { Identity } from "../agentkernel/membership.js" */
/** @import { ArtifactAccess, ArtifactGrant, ArtifactReceipt, ArtifactReceiver, ArtifactRef, ArtifactStore } from "../agentkernel/artifacts.js" */
import { randomUUID } from "node:crypto";
import { lstatSync, readFileSync, realpathSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { getuid } from "node:process";
import { id } from "../core/graph.js";
import { canonical } from "../core/wire.js";
import { checkJournal } from "../store/migration.js";
import { transaction } from "../store/transaction.js";
import { digest } from "./git.js";

/** @param {string} code @returns {never} */
function fail(code) {
  throw Object.assign(new Error("Artifact " + code), { code });
}

/** @param {number} value */
function count(value) {
  if (!Number.isSafeInteger(value) || value < 0) fail("invalid");
  return value;
}

/** @param {Identity} who @param {string} scope */
function identify(who, scope) {
  if (who.scope !== scope || count(who.generation) < 1) fail("denied");
  id(who.actor);
  id(who.instance);
  return { scope, actor: who.actor, instance: who.instance, generation: who.generation };
}

/** @param {ArtifactAccess} auth @param {ArtifactRef} ref @param {Identity} expected
 * @param {ArtifactGrant} [grant] */
function check(auth, ref, expected, grant) {
  const scope = ref.owner.scope;
  if (auth.authorized !== true || canonical(identify(auth.identity, scope)) !== canonical(expected) ||
      !Array.isArray(auth.mediaTypes) || !auth.mediaTypes.includes(ref.mediaType)) fail("denied");
  if (count(auth.nowMs) >= count(ref.expiresAtMs)) fail("expired");
  if (count(ref.size) > count(auth.maxBytes) || ref.size > count(auth.maxTotalBytes)) fail("quota");
  if (grant) {
    const { destination, mode, purpose, expiresAtMs } = grant;
    id(purpose);
    identify(destination, scope);
    if (!["bytes", "file", "upload"].includes(mode) || !Array.isArray(auth.routes) ||
        !auth.routes.some(r => canonical(r) === canonical({ destination, mode, purpose }))) fail("denied");
    if (count(expiresAtMs) > ref.expiresAtMs || expiresAtMs <= auth.nowMs) fail("expired");
  }
}

/** @param {unknown} data @param {ArtifactRef} ref */
function verify(data, ref) {
  if (!(data instanceof Uint8Array) || data.byteLength !== ref.size || digest(data) !== ref.sha256) fail("integrity");
  return new Uint8Array(data);
}

/** @param {ArtifactGrant} grant @param {string} handle @returns {ArtifactReceipt} */
function receipt(grant, handle) {
  if (typeof handle !== "string" || !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/u.test(handle)) fail("invalid");
  return { transfer: grant.id, binding: digest(grant), sha256: grant.ref.sha256, size: grant.ref.size, handle };
}

/** @param {Connection} db @param {string} scope @param {() => ArtifactAccess} current @returns {ArtifactStore} */
export function openArtifacts(db, scope, current) {
  id(scope);
  checkJournal(db);
  const area = canonical(scope);
  db.exec(`CREATE TABLE IF NOT EXISTS agentkernel_artifacts (
    area TEXT NOT NULL, name TEXT NOT NULL, revision INTEGER NOT NULL, ref TEXT NOT NULL,
    bytes BLOB NOT NULL, PRIMARY KEY(area,name,revision)
  ) STRICT;
  CREATE TABLE IF NOT EXISTS agentkernel_artifact_grants (
    area TEXT NOT NULL, request TEXT NOT NULL, transfer TEXT UNIQUE NOT NULL,
    binding TEXT NOT NULL, state TEXT NOT NULL, proof TEXT, PRIMARY KEY(area,request)
  ) STRICT`);
  const head = db.prepare("SELECT * FROM agentkernel_artifacts WHERE area=? AND name=? ORDER BY revision DESC LIMIT 1");
  const used = db.prepare("SELECT coalesce(sum(length(bytes)),0) AS n FROM agentkernel_artifacts WHERE area=?");
  const insert = db.prepare("INSERT INTO agentkernel_artifacts VALUES (?,?,?,?,?)");
  const prior = db.prepare("SELECT * FROM agentkernel_artifact_grants WHERE area=? AND request=?");
  const find = db.prepare("SELECT * FROM agentkernel_artifact_grants WHERE area=? AND transfer=?");
  const issue = db.prepare("INSERT INTO agentkernel_artifact_grants VALUES (?,?,?,?,'ready',NULL)");
  const update = db.prepare("UPDATE agentkernel_artifact_grants SET state=?,proof=? WHERE area=? AND transfer=?");

  /** @param {ArtifactRef} ref */
  function version(ref) {
    const row = head.get(area, canonical(ref.id));
    if (!row || row.ref !== canonical(ref)) fail("stale");
    return row;
  }

  /** @param {ArtifactGrant} grant */
  function active(grant) {
    const row = find.get(area, grant.id);
    if (!row || row.binding !== canonical(grant)) fail("denied");
    if (row.state === "revoked") fail("revoked");
    const auth = current();
    check(auth, grant.ref, grant.ref.owner, grant);
    return { row, source: version(grant.ref), auth };
  }

  return {
    publish(spec, input) {
      return transaction(db, () => {
        const auth = current();
        const { id: name, mediaType, version, expiresAtMs, source } = spec;
        id(name);
        if (!/^[a-z0-9.+-]+\/[a-z0-9.+-]+$/u.test(mediaType) || count(version) < 1) fail("invalid");
        const { run, task, attempt, revision } = source;
        for (const key of [run, task, attempt, revision]) id(key);
        if (!(input instanceof Uint8Array) || input.byteLength > count(auth.maxBytes)) fail("quota");
        const data = new Uint8Array(input);
        const ref = { id: name, mediaType, version, expiresAtMs, source: { run, task, attempt, revision },
          owner: identify(auth.identity, scope), sha256: digest(data), size: data.length };
        check(auth, ref, ref.owner);
        const key = canonical(name);
        const encoded = canonical(ref);
        const previous = head.get(area, key);
        if (previous?.ref === encoded) return ref;
        if (previous && canonical(JSON.parse(String(previous.ref)).owner) !== canonical(ref.owner)) fail("denied");
        if (version !== Number(previous?.revision ?? 0) + 1) fail("conflict");
        if (Number(used.get(area)?.n) + data.length > auth.maxTotalBytes) fail("quota");
        insert.run(area, key, version, encoded, data);
        return ref;
      });
    },
    grant(request, ref, route, expiresAtMs) {
      id(request);
      return transaction(db, () => {
        version(ref);
        const key = canonical(request);
        const previous = prior.get(area, key);
        const { purpose, mode } = route;
        const destination = identify(route.destination, scope);
        const grant = { id: previous ? String(previous.transfer) : randomUUID(), ref, destination, mode, purpose, expiresAtMs };
        check(current(), ref, ref.owner, grant);
        if (previous && previous.binding !== canonical(grant)) fail("conflict");
        if (previous?.state === "revoked") fail("revoked");
        if (!previous) issue.run(area, key, grant.id, canonical(grant));
        return structuredClone(grant);
      });
    },
    revoke(grant) {
      return transaction(db, () => {
        const auth = current();
        const row = find.get(area, grant.id);
        if (auth.authorized !== true || !row || row.binding !== canonical(grant) ||
          canonical(identify(auth.identity, scope)) !== canonical(grant.ref.owner)) fail("denied");
        if (row.state === "revoked") return false;
        db.prepare("UPDATE agentkernel_artifact_grants SET state='revoked' WHERE area=? AND transfer=?").run(area, grant.id);
        return true;
      });
    },
    check(grant) {
      transaction(db, () => { active(grant); });
    },
    retryUnsent(grant) {
      return transaction(db, () => {
        const { row, auth } = active(grant);
        if (row.state !== "inflight") return false;
        if (auth.verifyNonexecution?.(structuredClone(grant)) !== true) fail("unverified");
        const result = db.prepare(`UPDATE agentkernel_artifact_grants SET state='ready'
          WHERE area=? AND transfer=? AND state='inflight'`).run(area, grant.id);
        return Number(result.changes) === 1;
      });
    },
    async deliver(input, port) {
      if (db.isTransaction) fail("uncommitted");
      const grant = structuredClone(input);
      const local = transaction(db, () => {
        const { row, source } = active(grant);
        if (row.state === "accepted") return { proof: JSON.parse(String(row.proof)) };
        if (row.state === "inflight") return {};
        if (row.state !== "ready") fail("invalid");
        const data = verify(source.bytes, grant.ref);
        db.prepare("UPDATE agentkernel_artifact_grants SET state='inflight' WHERE area=? AND transfer=?").run(area, grant.id);
        return { data };
      });
      if (local.proof) return { status: "accepted", receipt: local.proof };
      let proof;
      try {
        const sent = local.data && await port.accept(structuredClone(grant), local.data);
        const observed = await port.inspect(structuredClone(grant));
        if (!observed) return { status: "unknown" };
        proof = receipt(grant, observed.handle);
        if (canonical(observed) !== canonical(proof) || local.data && canonical(sent) !== canonical(proof)) {
          return { status: "unknown" };
        }
      } catch {
        return { status: "unknown" };
      }
      return transaction(db, () => {
        const { row } = active(grant);
        if (row.state === "accepted" && row.proof !== canonical(proof)) fail("conflict");
        update.run("accepted", canonical(proof), area, grant.id);
        return { status: "accepted", receipt: proof };
      });
    },
  };
}

/** @param {string} dir */
function root(dir) {
  const info = lstatSync(dir, { bigint: true, throwIfNoEntry: false });
  if (!info || !info.isDirectory() || realpathSync(dir) !== dir ||
      Number(info.uid) !== getuid() || (Number(info.mode) & 0o077)) fail("directory");
  return [info.dev, info.ino, info.birthtimeNs].join("/");
}

/** @param {string} path */
function stamp(path) {
  const info = lstatSync(path, { bigint: true, throwIfNoEntry: false });
  if (!info || !info.isFile() || info.nlink !== 1n || realpathSync(path) !== path) fail("stale");
  return [info.dev, info.ino, info.birthtimeNs].join("/");
}

/** @param {Connection} db @param {string} scope
 * @param {() => ArtifactAccess & {readonly grant: ArtifactGrant}} current @param {string} [directory]
 * @returns {ArtifactReceiver} */
export function openArtifactReceiver(db, scope, current, directory) {
  id(scope);
  const area = canonical(scope);
  const instance = directory === undefined ? undefined : root(directory);
  checkJournal(db);
  db.exec(`CREATE TABLE IF NOT EXISTS agentkernel_artifact_inbox (
    area TEXT NOT NULL, transfer TEXT NOT NULL, binding TEXT NOT NULL, handle TEXT UNIQUE NOT NULL,
    bytes BLOB NOT NULL, PRIMARY KEY(area,transfer)
  ) STRICT`);
  const received = db.prepare("SELECT * FROM agentkernel_artifact_inbox WHERE area=? AND transfer=?");
  const usage = db.prepare("SELECT coalesce(sum(length(bytes)),0) AS n FROM agentkernel_artifact_inbox WHERE area=?");
  const insert = db.prepare("INSERT INTO agentkernel_artifact_inbox VALUES (?,?,?,?,?)");

  /** @param {ArtifactGrant} grant */
  function authorize(grant) {
    const auth = current();
    if (canonical(auth.grant) !== canonical(grant)) fail("denied");
    id(grant.id);
    identify(grant.ref.owner, scope);
    check(auth, grant.ref, grant.destination, grant);
    if (grant.mode === "file" && (!directory || root(directory) !== instance)) fail("directory");
    return auth;
  }

  /** @param {ArtifactGrant} grant */
  function load(grant) {
    const row = received.get(area, grant.id);
    if (!row) return;
    if (row.binding !== canonical(grant) || typeof row.handle !== "string") fail("conflict");
    return { data: verify(row.bytes, grant.ref), proof: receipt(grant, row.handle) };
  }

  /** @param {ArtifactGrant} grant */
  function content(grant) {
    return transaction(db, () => {
      authorize(grant);
      return load(grant) ?? fail("missing");
    });
  }

  return {
    accept(grant, payload) {
      return transaction(db, () => {
        const auth = authorize(grant);
        const data = verify(payload, grant.ref);
        const previous = load(grant);
        if (previous) return previous.proof;
        if (Number(usage.get(area)?.n) + data.length > auth.maxTotalBytes) fail("quota");
        const handle = randomUUID();
        insert.run(area, grant.id, canonical(grant), handle, data);
        return load(grant)?.proof ?? fail("missing");
      });
    },
    inspect(grant) {
      return transaction(db, () => {
        authorize(grant);
        return load(grant)?.proof;
      });
    },
    fetch(grant, handle) {
      const { proof, data } = content(grant);
      if (grant.mode !== "upload" || handle !== proof.handle) fail("denied");
      return data;
    },
    async use(grant, consume) {
      if (db.isTransaction) fail("uncommitted");
      const { data, proof } = content(grant);
      if (grant.mode === "bytes") return await consume({ mode: "bytes", bytes: data });
      if (grant.mode === "upload") return await consume({ mode: "upload", handle: proof.handle });
      if (!directory) fail("directory");
      const file = join(directory, randomUUID());
      let token;
      try {
        writeFileSync(file, data, { flag: "wx", mode: 0o600, flush: true });
        token = stamp(file);
        verify(readFileSync(file), grant.ref);
        return await consume({ mode: "file", file });
      } finally {
        if (token) {
          if (root(directory) !== instance || stamp(file) !== token) fail("stale");
          unlinkSync(file);
        }
      }
    },
  };
}
