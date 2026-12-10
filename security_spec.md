# Loom Academia Security Rules Specification (Phase 0 TDD)

## 1. Data Invariants
1. **Default Deny**: Every unmatched path is denied for reads and writes.
2. **Verified Identity**: Write operations require `request.auth != null` and `request.auth.token.email_verified == true` (except initial user profile creation at registration before clicking the verification link, which can only create a `role: 'student'` profile).
3. **No Self-Privilege Escalation**: Users cannot create or update their own `users/{uid}` document to set `role` to `admin`, `reviewer`, or `superadmin`, nor set `status` to `active` if suspended—except the single verified `SUPERADMIN_EMAIL` (`obadohenry87@gmail.com`) claiming `superadmin`.
4. **Immutable Question Versions**: Once `questions/{questionId}/versions/{version}` is created, it can never be updated or deleted.
5. **Unpublished Content Isolation**: Students can read a `questions/{questionId}` document (and its matching `publishedVersion` subdocument) ONLY when `status == 'published'` AND `publishedVersion != null` AND the student has an active enrollment in `courseId`.
6. **Answer-Key Isolation**: Students can never read or write `answerKeys/{keyId}`.
7. **Image Safe Delete**: An `images/{imageId}` document with `refCount > 0` cannot be deleted.
8. **Append-Only Audit Logs**: `auditLogs/{logId}` can only be created by verified staff (`superadmin`, `admin`, `reviewer`) with `actorUid == request.auth.uid` and `at == request.time`; updates and deletes are forbidden.
9. **Reviewer Boundaries**: Reviewers can verify/approve questions (`draft` / `awaiting_verification` / `approved`) in assigned courses, but cannot `publish` or `archive` questions, cannot delete courses/images, and cannot manage users.

## 2. The "Dirty Dozen" Attack Payloads
1. **Self-Admin Signup**: Unverified or regular user creates `users/{uid}` with `role: 'superadmin'`. -> `PERMISSION_DENIED`
2. **Role Escalation Update**: Signed-in student updates `users/{uid}` adding/changing `role: 'admin'`. -> `PERMISSION_DENIED`
3. **Unverified Superadmin Spoof**: User with `email: 'obadohenry87@gmail.com'` and `email_verified: false` tries to claim `role: 'superadmin'`. -> `PERMISSION_DENIED`
4. **PII Cross-Read**: Student A attempts `get(/users/{studentB})` or `list(/users)`. -> `PERMISSION_DENIED`
5. **Ghost Field Injection**: User updates `users/{uid}` with an unexpected shadow field `isBypass: true`. -> `PERMISSION_DENIED`
6. **Student Reading Draft Question**: Enrolled student reads `questions/{qId}` with `status: 'draft'` or `'approved'`. -> `PERMISSION_DENIED`
7. **Student Reading Answer Key**: Enrolled student reads `answerKeys/{qId_1}`. -> `PERMISSION_DENIED`
8. **Student Reading Unpublished Version**: Enrolled student reads `questions/{qId}/versions/2` when `publishedVersion == 1`. -> `PERMISSION_DENIED`
9. **Reviewer Publishing Question**: Reviewer updates `questions/{qId}` setting `status: 'published'`. -> `PERMISSION_DENIED`
10. **Mutating Immutable Question Version**: Admin attempts `update` or `delete` on `questions/{qId}/versions/1`. -> `PERMISSION_DENIED`
11. **Deleting Referenced Image**: Admin attempts `delete` on `images/{imgId}` where `refCount == 2`. -> `PERMISSION_DENIED`
12. **Tampering Audit Log**: Admin or student attempts `update` or `delete` on `auditLogs/{logId}`, or creates a log with forged `actorUid` or client-supplied past timestamp `at`. -> `PERMISSION_DENIED`
