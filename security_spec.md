# BNF-AI Firestore Security Specification (Phase 0 TDD)

## 1. Data Invariants
1. **Default-Deny Catch-All**: Any path not explicitly matched is denied for both read and write.
2. **PII Isolation**: User email is stored exclusively in `/users/{userId}/private/info` and is readable/writable only by `isOwner(userId)` or `isAdmin()`.
3. **Self-Assigned Role Prevention**: On `/users/{userId}` create, `role` MUST equal `'researcher'` (unless `isAdmin()`), and non-admins cannot mutate `role`.
4. **Strict Key & Size Enforcement**: Every create enforces `hasAll` + `hasOnly`, and every string/list enforces bounded `.size()` limits matching `firebase-blueprint.json`.
5. **Immutable Audit Fields & Server Timestamps**: `uid`, `ownerId`, and `createdAt` cannot change on update; `createdAt == request.time` on create and `updatedAt == request.time` on update.
6. **No Client-Delegated List Queries**: Every `allow list` validates `resource.data.ownerId == request.auth.uid`.
7. **Master Gate**: Every subcollection write under `/users/{userId}/...` verifies the parent `/users/{userId}` document exists (`exists(...)`).

## 2. The "Dirty Dozen" Adversarial Payloads
1. **Unauthenticated Read/Write**: Read or write `/users/u1` with `auth == null` -> `PERMISSION_DENIED`.
2. **Unverified Email Write**: Create workspace with `email_verified: false` -> `PERMISSION_DENIED`.
3. **Role Self-Escalation on Create**: Create `/users/u1` with `role: "admin"` as non-admin -> `PERMISSION_DENIED`.
4. **Role Escalation on Update**: Update `/users/u1` changing `role` from `"researcher"` to `"admin"` -> `PERMISSION_DENIED`.
5. **Shadow / Ghost Field Injection**: Create `/users/u1/workspaces/w1` with extra `isVerified: true` -> `PERMISSION_DENIED`.
6. **Cross-Tenant PII Read**: Authenticated `u2` reads `/users/u1/private/info` -> `PERMISSION_DENIED`.
7. **Owner ID Spoofing**: `u2` creates `/users/u2/workspaces/w1` with `ownerId: "u1"` -> `PERMISSION_DENIED`.
8. **ID Poisoning**: Document ID > 128 chars or containing invalid characters (`../evil`) -> `PERMISSION_DENIED`.
9. **Oversized String ("Denial of Wallet")**: `notes` > 2000 chars or `summary` > 1000 chars -> `PERMISSION_DENIED`.
10. **Unbounded Array / Invalid Element Type**: `watchlist` with > 20 entries or non-string first element `[123]` -> `PERMISSION_DENIED`.
11. **Forged Client Timestamp**: `createdAt` != `request.time` on create or `updatedAt` != `request.time` on update -> `PERMISSION_DENIED`.
12. **Immutable Field Tampering**: Update changing `createdAt` or `ownerId` -> `PERMISSION_DENIED`.
