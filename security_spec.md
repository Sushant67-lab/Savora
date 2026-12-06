# Savora Firestore Security Specification (Phase 0)

## 1. Data Invariants
1. All Firestore access is denied by default unless explicitly permitted on a matched collection.
2. Users must be authenticated and have a verified email (`request.auth.token.email_verified == true`) for all reads and writes.
3. A `UserProfile` document at `/users/{userId}` may only be accessed by the exact owning user (`request.auth.uid == userId`), and `list` queries on `/users` are strictly forbidden to prevent PII enumeration.
4. `uid`, `email`, and `createdAt` on `/users/{userId}` are immutable after creation; `createdAt` and `updatedAt` must equal `request.time`.
5. A `RecentSearch` document at `/users/{userId}/recentSearches/{searchId}` can only exist when its parent `/users/{userId}` document exists, must set `userId == request.auth.uid`, and is immutable once created (`allow update: if false`).
6. Every document ID and string field enforces explicit type, key-allowlist (`hasAll` + `hasOnly`), and length boundaries.

## 2. Adversarial Test Payloads ("Dirty Dozen")
1. **Unauthenticated read/write**: Read `/users/user1` with `auth == null` -> `PERMISSION_DENIED`.
2. **Unverified email spoofing**: Create `/users/user1` with `auth.uid == 'user1'` and `auth.token.email_verified == false` -> `PERMISSION_DENIED`.
3. **Cross-user profile read**: Read `/users/user2` as `user1` -> `PERMISSION_DENIED`.
4. **Blanket users list scraping**: List `/users` as `user1` -> `PERMISSION_DENIED`.
5. **UID spoofing on profile create**: Create `/users/user1` with `{ uid: 'user2', ... }` -> `PERMISSION_DENIED`.
6. **Ghost field injection**: Create `/users/user1` with extra `{ isAdmin: true }` -> `PERMISSION_DENIED`.
7. **Forged client timestamp**: Create `/users/user1` with `createdAt: Timestamp(2020-01-01)` instead of `request.time` -> `PERMISSION_DENIED`.
8. **Immutable field tampering on update**: Update `/users/user1` changing `email` or `createdAt` -> `PERMISSION_DENIED`.
9. **Oversized string DoS**: Create `/users/user1` with `displayName` length 500 -> `PERMISSION_DENIED`.
10. **Invalid path ID poisoning**: Write `/users/user1$bad!/recentSearches/s1` -> `PERMISSION_DENIED`.
11. **Orphaned subcollection write**: Create `/users/user1/recentSearches/s1` when `/users/user1` does not exist -> `PERMISSION_DENIED`.
12. **Mutation of immutable search log**: Update `/users/user1/recentSearches/s1` -> `PERMISSION_DENIED`.
