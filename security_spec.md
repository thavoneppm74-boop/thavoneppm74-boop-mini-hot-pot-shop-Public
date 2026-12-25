# Security Specification — Mini Hot Pot Shop (`mini-hot-pot-shop`)

## 1. Data Invariants
1. Every document lives under `/shops/{ownerUid}` where `ownerUid == request.auth.uid` (or verified admin `designingwebappsalls@gmail.com`) and `request.auth.token.email_verified == true`.
2. Subcollections (`categories`, `menu`, `tables`, `receipts`, `debts`, `snapshots`) require the parent `/shops/{ownerUid}` document to exist (verified via `existsAfter` on create and `exists`/`get` on update) with matching `ownerId`.
3. Every string has an explicit `.size()` bound, every ID matches `^[a-zA-Z0-9_\-]+$`, `aliases` list is bounded to `<= 15`, and `updatedAt == request.time`.
4. Once a `DebtDoc` reaches `status == 'paid'`, its status is terminal and cannot revert to `'unpaid'`.

## 2. Dirty Dozen Adversarial Payloads
1. Unauthenticated read/write to `/shops/{ownerUid}` -> `PERMISSION_DENIED`.
2. Verified user A reading or listing user B's `/shops/{B}/debts` -> `PERMISSION_DENIED`.
3. Unverified email user (`email_verified == false`) creating a shop -> `PERMISSION_DENIED`.
4. Spoofed `ownerId` inside payload (`ownerId: 'victim_uid'`) under attacker's path -> `PERMISSION_DENIED`.
5. Shadow field injection (`{ ..., isAdmin: true }`) on create or update -> `PERMISSION_DENIED`.
6. Oversized document ID (`150` chars or containing `/` / `$`) -> `PERMISSION_DENIED`.
7. Client-forged `updatedAt` timestamp instead of `request.time` -> `PERMISSION_DENIED`.
8. Changing `ownerId` on update -> `PERMISSION_DENIED`.
9. Unbounded `aliases` array (`16` strings) -> `PERMISSION_DENIED`.
10. Invalid `aliases[0]` element type (number instead of string) -> `PERMISSION_DENIED`.
11. Reverting a `'paid'` debt back to `'unpaid'` -> `PERMISSION_DENIED`.
12. Storing >2000 char base64 blob inside `MenuItemDoc.imageUrl` -> `PERMISSION_DENIED`.
