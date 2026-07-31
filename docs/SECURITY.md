# MazadTN Backend — Security Architecture

## Overview

The security architecture provides defence-in-depth across all layers of the NestJS backend:

| Layer | Mechanism |
|---|---|
| Transport | HTTPS/TLS, HSTS |
| Application | JWT access tokens (15 min), rotating refresh tokens (7 days) |
| Authentication | bcrypt password hashing (rounds=12), brute-force protection |
| Authorisation | Role-based access control (RBAC), IP whitelist for admin routes |
| MFA | TOTP (RFC 6238) with backup codes |
| Audit | Immutable security event log in `mazadtn.security_audit_logs` |
| Headers | Helmet / manual headers (CSP, HSTS, X-Frame-Options, etc.) |
| Database | Least-privilege DB user, RLS-ready schema |

---

## Security Module Structure

```
src/modules/security/
├── entities/
│   ├── refresh-token.entity.ts    # Hashed refresh tokens (bcrypt)
│   ├── brute-force.entity.ts      # Failed login attempt tracking
│   └── mfa-secret.entity.ts       # AES-256-encrypted TOTP secrets
├── decorators/
│   ├── roles.decorator.ts         # @Roles(UserRole.ADMIN)
│   ├── public.decorator.ts        # @Public() — bypass JWT guard
│   └── audit.decorator.ts         # @AuditAction('USER_LOGIN')
├── guards/
│   ├── roles.guard.ts             # RBAC enforcement
│   ├── ip-whitelist.guard.ts      # Admin route IP restriction
│   └── brute-force.guard.ts       # Pre-login attempt check
├── services/
│   ├── brute-force.service.ts     # Attempt tracking and blocking
│   ├── mfa.service.ts             # TOTP lifecycle management
│   └── token.service.ts           # JWT access + refresh tokens
├── middleware/
│   └── security.middleware.ts     # Headers, request ID, logging
├── security-audit.service.ts      # Security event persistence
├── security.controller.ts         # /api/security/* endpoints
└── security.module.ts             # Module wiring and exports
```

---

## Required Environment Variables

Add these to your `.env` file:

```dotenv
# JWT
JWT_SECRET=<64-character-random-hex>       # REQUIRED — min 32 chars in production
JWT_EXPIRES_IN=15m                          # Access token expiry
JWT_REFRESH_EXPIRES_IN=7d                  # Refresh token expiry

# MFA encryption
MFA_ENCRYPTION_KEY=<64-char-hex>           # AES-256 key for TOTP secrets
# Generate: node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"

# Admin IP whitelist (comma-separated)
ADMIN_IP_WHITELIST=192.168.1.10,10.0.0.5   # Leave empty to disable (dev only)

# CORS
ALLOWED_ORIGINS=https://mazadtn.com,https://www.mazadtn.com

# Backup
BACKUP_PASSPHRASE=<strong-random-passphrase>
BACKUP_DIR=/var/backups/mazadtn

# Database (use least-privilege user)
DB_HOST=localhost
DB_PORT=5432
DB_USER=mazadtn_app
DB_PASSWORD=<app-db-password>
DB_NAME=mazadtn
```

---

## User Roles

| Role | Description |
|---|---|
| `super_admin` | Full access — bypasses all role checks |
| `admin` | Platform administration |
| `moderator` | Content moderation |
| `seller` | Auction lot management |
| `buyer` | Bidding and purchases |
| `guest` | Unauthenticated / limited access |

Apply roles to routes with the `@Roles()` decorator:

```typescript
@Roles(UserRole.ADMIN, UserRole.SUPER_ADMIN)
@UseGuards(RolesGuard)
@Get('admin/users')
listUsers() {}
```

---

## IP Whitelist Configuration

### Setting up the whitelist

Set `ADMIN_IP_WHITELIST` in your `.env`:

```dotenv
ADMIN_IP_WHITELIST=192.168.1.10,10.0.0.5,203.0.113.42
```

The guard is applied automatically to all paths starting with:
- `/api/admin/*`
- `/api/pricing/admin/*`
- `/api/security/admin/*`
- `/api/users/admin/*`
- `/api/settings/admin/*`

### Development mode

If `ADMIN_IP_WHITELIST` is empty or not set, the guard is disabled. A warning is logged:
```
[Security] WARNING: ADMIN_IP_WHITELIST is not set — admin routes are accessible from any IP!
```

### Behind a reverse proxy (nginx/Traefik)

The guard reads `X-Forwarded-For` first, then `X-Real-IP`, then `req.ip`. Ensure your proxy sets these headers and strips untrusted values:

```nginx
# nginx — strip client-supplied X-Forwarded-For and set from $remote_addr
proxy_set_header X-Forwarded-For $remote_addr;
proxy_set_header X-Real-IP $remote_addr;
```

---

## MFA Setup

### User flow

1. `POST /api/security/mfa/setup` — returns `{ secret, qrCode, backupCodes }`
2. User scans QR code in authenticator app (Google Authenticator, Authy, etc.)
3. `POST /api/security/mfa/verify` with `{ token }` — activates MFA
4. User saves the 10 backup codes in a secure location

### Backup codes

- 10 single-use 8-character codes generated on setup
- Each code is bcrypt-hashed (rounds=12) before storage
- Consumed codes are removed immediately on use
- `POST /api/security/mfa/backup-codes` with `{ code }`

### TOTP secret encryption

Secrets are encrypted with AES-256-GCM before storage. Set `MFA_ENCRYPTION_KEY` to a 64-char hex string:

```bash
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

---

## Token Architecture

### Access tokens (JWT)

- Short-lived: 15 minutes
- Stateless — no DB lookup on every request
- Payload: `{ sub, email, role }`
- Algorithm: HS256

### Refresh tokens

- Long-lived: 7 days
- Stored as bcrypt hash in `mazadtn.refresh_tokens`
- Bound to issuing IP (warning logged on IP change)
- Rotated on every use (old token revoked, new one issued)
- `POST /api/security/auth/refresh` with `{ refreshToken }`

### Logout

- Single device: `POST /api/security/auth/logout` with `{ refreshToken }`
- All devices: call `TokenService.revokeAllUserTokens(userId)` from AuthService

---

## Brute-Force Protection

- Max 5 failed attempts per email per 15-minute window
- Block duration: 30 minutes
- Applied via `BruteForceGuard` on the login route
- Records stored in `mazadtn.brute_force_tracking`

To integrate with AuthService:

```typescript
// After failed login:
await this.bruteForceService.recordAttempt(email);

// After successful login:
await this.bruteForceService.resetAttempts(email);
```

---

## Audit Logging

All security events are persisted to `mazadtn.security_audit_logs`:

```sql
SELECT action, user_id, ip_address, severity, created_at
FROM mazadtn.security_audit_logs
WHERE severity IN ('HIGH', 'CRITICAL')
ORDER BY created_at DESC
LIMIT 100;
```

View via API: `GET /api/security/admin/audit-logs` (admin role + IP whitelist required).

### Severity levels

| Severity | Events |
|---|---|
| LOW | Successful login, token refresh, logout |
| MEDIUM | MFA enable/disable, password change, admin access |
| HIGH | Failed login, permission denied, MFA failure |
| CRITICAL | Brute-force block, IP violation, suspicious activity |

---

## PostgreSQL Security Setup

Run the setup script once after database creation:

```bash
psql -h localhost -U postgres -f scripts/pg_security_setup.sql
```

This creates:
- `mazadtn_app` — application user (read/write, no superuser)
- `mazadtn_readonly` — reporting user (read-only)

### pg_hba.conf recommended configuration

```
# TYPE  DATABASE        USER            ADDRESS         METHOD
local   all             postgres                        peer
local   mazadtn         mazadtn_app                     scram-sha-256
local   mazadtn         mazadtn_readonly                scram-sha-256
host    mazadtn         mazadtn_app     127.0.0.1/32    scram-sha-256
host    mazadtn         mazadtn_readonly 127.0.0.1/32   scram-sha-256
host    all             all             0.0.0.0/0       reject
```

Reload after editing: `SELECT pg_reload_conf();`

---

## SSL Setup

### PostgreSQL SSL (postgresql.conf)

```ini
ssl = on
ssl_cert_file = 'server.crt'
ssl_key_file = 'server.key'
ssl_ca_file = 'root.crt'
ssl_protocols = 'TLSv1.2,TLSv1.3'
ssl_ciphers = 'HIGH:!aNULL:!eNULL:!EXPORT:!DES:!RC4:!MD5:!PSK:!SRP:!CAMELLIA'
```

### nginx SSL (recommended)

```nginx
server {
  listen 443 ssl http2;
  server_name mazadtn.com;

  ssl_certificate     /etc/ssl/certs/mazadtn.crt;
  ssl_certificate_key /etc/ssl/private/mazadtn.key;
  ssl_protocols       TLSv1.2 TLSv1.3;
  ssl_ciphers         HIGH:!aNULL:!MD5;
  ssl_prefer_server_ciphers on;
  ssl_session_cache   shared:SSL:10m;

  add_header Strict-Transport-Security "max-age=31536000; includeSubDomains; preload" always;

  location /api {
    proxy_pass http://127.0.0.1:3000;
    proxy_set_header Host $host;
    proxy_set_header X-Real-IP $remote_addr;
    proxy_set_header X-Forwarded-For $remote_addr;
    proxy_set_header X-Forwarded-Proto $scheme;
  }
}
```

---

## Backup Procedure

### Setup

```bash
chmod +x scripts/backup.sh

# Required environment variables
export DB_HOST=localhost
export DB_USER=mazadtn_app
export DB_PASSWORD=<password>
export DB_NAME=mazadtn
export BACKUP_PASSPHRASE=<strong-passphrase>
export BACKUP_DIR=/var/backups/mazadtn
```

### Manual backup

```bash
./scripts/backup.sh
```

### Automated daily backup (cron)

```cron
# Run backup at 02:00 every day
0 2 * * * /bin/bash /path/to/mazadtn-backend/scripts/backup.sh >> /var/log/mazadtn-backup.log 2>&1
```

### Restore

```bash
# Decrypt
gpg --decrypt mazadtn_20260101_020000.dump.gpg > restore.dump

# Restore to database
pg_restore -h $DB_HOST -U $DB_USER -d $DB_NAME -F c --clean restore.dump

# Remove plaintext dump
rm -f restore.dump
```

---

## Recommended Optional Packages

Install these packages for full security functionality:

```bash
# Security headers
npm install helmet @types/helmet

# TOTP (MFA)
npm install speakeasy @types/speakeasy

# QR code generation
npm install qrcode @types/qrcode

# Response compression
npm install compression @types/compression
```

---

## Security Checklist

### Pre-production

- [ ] `JWT_SECRET` is at least 64 random hex characters
- [ ] `MFA_ENCRYPTION_KEY` is a 64-char random hex string
- [ ] `ADMIN_IP_WHITELIST` is configured with known admin IPs
- [ ] `ALLOWED_ORIGINS` contains only production domains
- [ ] `DB_USER` is set to `mazadtn_app` (not `postgres`)
- [ ] `BACKUP_PASSPHRASE` is a strong random string stored in a password manager
- [ ] `NODE_ENV=production` is set in production environment
- [ ] SSL/TLS is enabled on the database server
- [ ] nginx (or other proxy) forces HTTPS with HSTS
- [ ] `helmet` npm package is installed
- [ ] `synchronize: false` in TypeORM config (uses migrations, not auto-sync)
- [ ] pg_hba.conf requires `scram-sha-256` (not `trust` or `md5`)
- [ ] Automated daily backups are configured and tested
- [ ] Backup restoration has been tested in a staging environment
- [ ] `pgaudit` extension is enabled for query-level auditing
- [ ] Rate limiting is enabled (`@nestjs/throttler`)
- [ ] Log aggregation is configured (ELK stack, Loki, CloudWatch, etc.)

### Ongoing

- [ ] Review `HIGH`/`CRITICAL` audit log entries daily
- [ ] Rotate JWT_SECRET every 90 days (requires all users to re-login)
- [ ] Rotate MFA_ENCRYPTION_KEY annually (requires re-encrypting all secrets)
- [ ] Review IP whitelist when team changes
- [ ] Test backup restoration quarterly
- [ ] Update dependencies monthly (`npm audit fix`)
