# Firestore Security Specification — Nhật Ký Sử Dụng Phòng Tin Học

## 1. Data Invariants
1. **Default-Deny Safety Net**: Every path not explicitly matched is denied for both read and write.
2. **Verified Identity Mandate**: All non-system-admin reads and writes require `request.auth != null && request.auth.token.email_verified == true`.
3. **Master Gate Membership**: Subcollection access under `/schools/{schoolId}/*` requires an active membership document at `/schools/{schoolId}/members/$(request.auth.uid)` with `status == 'active'`. Revoking or marking a member inactive immediately terminates all subcollection access.
4. **No Self-Admin Escalation**: A user may only create a `role: 'admin'` member record atomically while creating a new `/schools/{schoolId}` document where `ownerUid == request.auth.uid`. Joining an existing school via `joinCode` strictly enforces `role == 'teacher'` and validates `joinCodeUsed == school.joinCode`.
5. **PII Isolation**: `/userLinks/{uid}` is readable/writable only by `uid == request.auth.uid` (or system admin). `/schools/{schoolId}/members/{memberUid}` containing email/phone PII is readable only by the member themselves, school admins, or system admin — never by arbitrary school members or external users. `/schoolInvites/{joinCode}` contains zero PII and disallows `list`.
6. **Teacher Ownership Boundary**: A teacher (`role == 'teacher'`) can only modify their own `/schools/{schoolId}/teachers/{teacherId}` (LBG, signature, contact fields) and their own `/schools/{schoolId}/teacherDiaries/{teacherId}`. Only school admins can modify `/schools/{schoolId}` `roomConfig`, `/schools/{schoolId}/ppct/{chunkId}`, other teachers' profiles/diaries, or member roles.
7. **Immutable & Server-Timestamp Fields**: `createdAt`, `ownerUid`, `schoolId`, and `uid` are immutable after creation. `createdAt == request.time` on create and `updatedAt == request.time` on create/update.
8. **Strict Key & Volumetric Validation**: Every entity has an `isValid[Entity]` helper validating required/allowed keys, string sizes, list bounds, regex IDs (`^[a-zA-Z0-9_\-]+$`), and enum domains. Every update uses `affectedKeys().hasOnly(...)` paired with `isValid[Entity]`.

## 2. The "Dirty Dozen" Attack Payloads (All Must Return PERMISSION_DENIED)
1. **Shadow Field Injection on School Create**: Adding `"isPremium": true` to `/schools/school1`.
2. **Self-Admin Escalation on Join**: Teacher joining `/schools/school1/members/uid_attacker` with `role: "admin"` and valid `joinCodeUsed`.
3. **Invalid Join Code Spoofing**: Attacker creating `/schools/school1/members/uid_attacker` with `role: "teacher"` and `joinCodeUsed: "WRONG1"`.
4. **Unverified Email Spoofing**: Request claiming admin email `trananh123k@gmail.com` with `email_verified: false`.
5. **PII Cross-Member Read**: Teacher A attempting `get` on `/schools/school1/members/uid_teacher_b`.
6. **Invite Code Scraping (`list`)**: Authenticated user attempting `list` on `/schoolInvites`.
7. **ID Poisoning**: Creating `/schools/a..very..long..invalid$id` with illegal characters or >128 chars.
8. **Cross-Teacher Signature Tampering**: Teacher A updating `/schools/school1/teachers/gv_teacher_b` to overwrite `signatureUrl`.
9. **Cross-Teacher Diary Tampering**: Teacher A updating `/schools/school1/teacherDiaries/gv_teacher_b`.
10. **Non-Admin PPCT Modification**: Teacher A updating `/schools/school1/ppct/ppct_main`.
11. **Immutable Field Tampering / Client Timestamp Forgery**: School admin updating `/schools/school1` while mutating `ownerUid` or setting `updatedAt` to a past client timestamp.
12. **Member Role Self-Promotion on Update**: Teacher A updating their own `/schools/school1/members/uid_a` with `role: "admin"` or `status: "active"` after being marked `"resigned"`.
