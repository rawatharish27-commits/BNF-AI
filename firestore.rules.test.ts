import fs from "node:fs";
import path from "node:path";
import assert from "node:assert/strict";
import test from "node:test";

const ROOT = process.cwd();
const rules = fs.readFileSync(path.join(ROOT, "firestore.rules"), "utf-8");
const blueprint = JSON.parse(fs.readFileSync(path.join(ROOT, "firebase-blueprint.json"), "utf-8")) as {
  entities: Record<string, { required?: string[]; properties: Record<string, { maxLength?: number }> }>;
  firestore: Record<string, unknown>;
};

test("Phase 0 Security Spec: Global safety net, PII split, and all blueprint collections are covered", () => {
  assert.ok(rules.includes("rules_version = '2';"));
  assert.ok(rules.includes("match /{document=**} {\n      allow read, write: if false;\n    }"));
  assert.ok("/users/{userId}" in blueprint.firestore);
  assert.ok("/users/{userId}/private/info" in blueprint.firestore);
  assert.ok("/users/{userId}/workspaces/{workspaceId}" in blueprint.firestore);
  assert.ok("/users/{userId}/snapshots/{snapshotId}" in blueprint.firestore);

  const publicUserProps = Object.keys(blueprint.entities.UserProfile.properties);
  assert.equal(publicUserProps.includes("email"), false, "PII email must be isolated from public UserProfile");
});

test("Dirty Dozen Invariants: Rules enforce verification, size bounds, immutable fields, and list scoping", () => {
  // Unverified email blocked on writes
  assert.ok(rules.includes("request.auth.token.email_verified == true"));
  // Role self-escalation blocked on create & update
  assert.ok(rules.includes("incoming().role == 'researcher' || isAdmin()"));
  assert.ok(rules.includes("incoming().role == existing().role"));
  // Strict key allowlisting against ghost fields
  assert.ok(rules.includes("data.keys().hasAll("));
  assert.ok(rules.includes("data.keys().hasOnly("));
  assert.ok(rules.includes("affectedKeys().hasOnly("));
  // ID poisoning regex + length guard
  assert.ok(rules.includes("id.size() <= 128 && id.matches('^[a-zA-Z0-9_\\\\-]+$')"));
  // String & array Denial-of-Wallet guards matching blueprint maxLength
  assert.ok(rules.includes(`data.notes.size() <= ${blueprint.entities.ResearchWorkspace.properties.notes.maxLength}`));
  assert.ok(rules.includes(`data.summary.size() <= ${blueprint.entities.ResearchSnapshot.properties.summary.maxLength}`));
  assert.ok(rules.includes("data.watchlist is list && data.watchlist.size() <= 20"));
  // Server timestamps & immutable ownerId/createdAt
  assert.ok(rules.includes("incoming().createdAt == request.time"));
  assert.ok(rules.includes("incoming().updatedAt == request.time"));
  assert.ok(rules.includes("incoming().createdAt == existing().createdAt"));
  assert.ok(rules.includes("incoming().ownerId == existing().ownerId"));
  // List queries enforce ownerId == request.auth.uid
  assert.ok(rules.includes("allow list: if isSignedIn() && existing().ownerId == request.auth.uid;"));
  assert.equal(/allow list:\s*if\s*isSignedIn\(\)\s*;/.test(rules), false);
});
