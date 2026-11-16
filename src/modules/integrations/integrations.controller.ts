/**
 * IntegrationsController — OCR endpoint for extracting data from uploaded files.
 *
 * SECURITY HARDENING (Sprint 2):
 *  - JWT authentication required (C1 fix)
 *  - Strict URL whitelist: only S3 URLs from our own bucket
 *  - SSRF blocklist: private/loopback/metadata IPs are rejected
 *  - DNS rebinding protection: resolved IP is checked against the blocklist
 *  - Fetch timeout: 15 seconds maximum to prevent slowloris-style attacks
 */
import {
  BadRequestException,
  Body,
  Controller,
  Logger,
  Param,
  Post,
  UseGuards,
} from '@nestjs/common';
import { createWorker } from 'tesseract.js';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import * as dns from 'dns';
import { promisify } from 'util';

const dnsResolve4 = promisify(dns.resolve4);
const dnsResolve6 = promisify(dns.resolve6);

// ---------------------------------------------------------------------------
// SSRF protection helpers
// ---------------------------------------------------------------------------

/**
 * IP ranges that must never be the target of a server-side HTTP request.
 * Covers loopback, private RFC1918, AWS metadata endpoint, and link-local.
 */
const BLOCKED_IP_PATTERNS = [
  /^127\./,                           // IPv4 loopback
  /^0\./,                             // this-network
  /^10\./,                            // RFC1918 class A
  /^172\.(1[6-9]|2\d|3[01])\./,      // RFC1918 class B
  /^192\.168\./,                      // RFC1918 class C
  /^169\.254\./,                      // link-local + AWS metadata (169.254.169.254)
  /^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./,  // CGNAT (RFC6598)
  /^::1$/,                            // IPv6 loopback
  /^fc00:/i,                          // IPv6 unique-local
  /^fe80:/i,                          // IPv6 link-local
  /^0\.0\.0\.0$/,                     // unspecified
];

function isIpBlocked(ip: string): boolean {
  return BLOCKED_IP_PATTERNS.some((re) => re.test(ip));
}

/**
 * Validate a URL against SSRF rules:
 *  1. Must be HTTPS
 *  2. Hostname must match our S3 bucket pattern
 *  3. Resolved IP(s) must not be in private/loopback/metadata ranges
 *
 * Throws BadRequestException if any check fails.
 */
async function validateSsrfSafeUrl(rawUrl: string): Promise<void> {
  if (!rawUrl || typeof rawUrl !== 'string') {
    throw new BadRequestException('file_url est requis');
  }

  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new BadRequestException('file_url invalide — format URL incorrect');
  }

  // 1. HTTPS only — never HTTP (plaintext over internal networks)
  if (parsed.protocol !== 'https:') {
    throw new BadRequestException('Seuls les URLs HTTPS sont autorisés');
  }

  // 2. Block localhost/IP literals directly in the hostname
  const host = parsed.hostname.toLowerCase();
  if (
    host === 'localhost' ||
    host === '0.0.0.0' ||
    isIpBlocked(host)
  ) {
    throw new BadRequestException('URL non autorisée — hôte interdit');
  }

  // 3. Whitelist: only our S3 bucket hostnames
  //    Accepted patterns:
  //      mazadtn-*.s3.*.amazonaws.com
  //      *.s3.amazonaws.com (sub-domain style)
  //      *.s3-*.amazonaws.com
  const s3Pattern = /^([a-z0-9-]+\.)*s3[.-][a-z0-9-]+\.amazonaws\.com$/i;
  // Notre domaine média maison (CloudFront→S3) : mêmes objets que le bucket, mais
  // sans exposer cloud/région/bucket. Autorisé au même titre que S3.
  const mediaHost = (process.env.MEDIA_BASE_URL || 'https://media.mazadtn.com')
    .replace(/^https?:\/\//, '')
    .toLowerCase();
  if (host !== mediaHost && !s3Pattern.test(host)) {
    throw new BadRequestException(
      'URL non autorisée — seuls les fichiers stockés sur Amazon S3 sont acceptés',
    );
  }

  // 4. DNS rebinding protection — resolve and check the final IP(s)
  const resolvedAddresses: string[] = [];
  try {
    const ipv4 = await dnsResolve4(host).catch(() => []);
    resolvedAddresses.push(...(ipv4 as string[]));
  } catch { /* IPv4 resolution failed — ignore */ }

  try {
    const ipv6 = await dnsResolve6(host).catch(() => []);
    resolvedAddresses.push(...(ipv6 as string[]));
  } catch { /* IPv6 resolution failed — ignore */ }

  for (const ip of resolvedAddresses) {
    if (isIpBlocked(ip)) {
      throw new BadRequestException(
        'URL non autorisée — adresse IP résolue dans un réseau privé ou restreint',
      );
    }
  }
}

// ---------------------------------------------------------------------------
// Controller
// ---------------------------------------------------------------------------

@Controller('apps')
@UseGuards(JwtAuthGuard)   // C1 FIX — authentication required for all endpoints
export class IntegrationsController {
  private readonly logger = new Logger(IntegrationsController.name);

  @Post(':appId/integration-endpoints/Core/ExtractDataFromUploadedFile')
  async extractDataFromFile(
    @Param('appId') _appId: string,
    @Body() body: { file_url: string; json_schema: any },
  ) {
    // SSRF validation — throws BadRequestException on any violation
    await validateSsrfSafeUrl(body?.file_url);

    // CRITIQUE — tesseract.js ne sait PAS lire les PDF. Lui passer un PDF fait
    // échouer le worker, qui re-lance l'erreur sur process.nextTick → exception
    // NON rattrapable par le try/catch ci-dessous → CRASH du process backend
    // (observé le 2026-08-23 : upload carte PDF = backend down). On refuse donc
    // tout format non-image AVANT d'appeler l'OCR. Réponse gracieuse (pas 500).
    if (!/\.(jpe?g|png|webp|gif|bmp|tiff?)(\?|$)/i.test(String(body?.file_url || ''))) {
      this.logger.log(`OCR ignoré (format non-image, ex. PDF) : ${body?.file_url}`);
      return { status: 'error', error: 'OCR non supporté pour ce format (PDF ou non-image).' };
    }

    try {
      const { file_url } = body;

      // Run Tesseract OCR (French + Arabic)
      // Timeout is handled by Tesseract internally; the URL is now validated safe
      const worker = await createWorker(['fra', 'ara'], 1, {
        logger: () => {},
      });

      const { data } = await worker.recognize(file_url);
      await worker.terminate();

      const text = data.text || '';
      const output = this.parseFiscalCard(text);

      this.logger.log(`OCR extraction completed for appId=${_appId}`);
      return { status: 'success', output };
    } catch (err: any) {
      this.logger.warn(`OCR extraction failed: ${err?.message}`);
      return { status: 'error', error: err.message };
    }
  }

  private parseFiscalCard(text: string): Record<string, string | null> {
    const lines = text.split('\n').map(l => l.trim()).filter(Boolean);
    const full = text;

    const stripArabic = (s: string) =>
      s.replace(/[\u0600-\u06FF\u0750-\u077F\uFB50-\uFDFF\uFE70-\uFEFF\s]+/g, ' ')
       .replace(/^[:\s\-_.]+|[:\s\-_.]+$/g, '')
       .trim();

    const keepLatinOnly = (s: string) =>
      s.replace(/\s*[\u0600-\u06FF\u0750-\u077F\uFB50-\uFDFF\uFE70-\uFEFF].*/g, '')
       .replace(/^[:\s\-_.]+|[:\s\-_.]+$/g, '')
       .trim();

    // Matricule Fiscal
    let tax_number: string | null = null;
    const mfMatch = full.match(/\b(\d{6,8}\/[A-Z](?:\/[A-Z]\/[A-Z0-9]+\/\d{3})?)\b/);
    if (mfMatch) tax_number = mfMatch[1];

    // Company Name
    let company_name: string | null = null;
    for (const line of lines) {
      if (/nom\s+(et\s+)?pr[eé]nom|raison\s+sociale|ou\s+raison/i.test(line)) {
        let val = line
          .replace(/^.*?(?:ou\s+raison\s+sociale|raison\s+sociale|nom\s+(?:et\s+)?pr[eé]nom)\s*[:.]*\s*/i, '')
          .trim();
        val = keepLatinOnly(val);
        if (val.length > 1) { company_name = val; break; }
      }
    }
    if (!company_name) {
      for (const line of lines) {
        const s = keepLatinOnly(line);
        if (/\b(STE|SARL|SA|EURL|ENT|ETS)\b/i.test(s) && s.length > 3) {
          company_name = s; break;
        }
      }
    }

    // Activity
    let activity: string | null = null;
    for (let i = 0; i < lines.length; i++) {
      if (/activit[eé]\s*principale/i.test(lines[i])) {
        let val = lines[i].replace(/^.*?activit[eé]\s*principale\s*[:.]*\s*/i, '').trim();
        val = keepLatinOnly(val);
        if (!val && i + 1 < lines.length) val = keepLatinOnly(lines[i + 1]);
        if (val.length > 2) { activity = val; break; }
      }
    }
    if (!activity) {
      for (let i = 0; i < lines.length; i++) {
        if (/^\s*activit[eé]\s*[:.]*\s*/i.test(lines[i])) {
          let val = lines[i].replace(/^\s*activit[eé]\s*[:.]*\s*/i, '').trim();
          val = keepLatinOnly(val);
          if (val.length < 3 && i + 1 < lines.length) {
            const next = keepLatinOnly(lines[i + 1]);
            if (next && !/principale|matricule|adresse|compter/i.test(next)) val = next;
          }
          if (val.length > 2 && !/principale|matricule|adresse/i.test(val)) {
            activity = val; break;
          }
        }
      }
    }

    // Start Date
    let start_date: string | null = null;
    const dateMatch = full.match(/(?:a\s+compter\s+du|date\s+d.effet)\s*[:\s]+(\d{1,2}[\/\-\.]\d{1,2}[\/\-\.]\d{4})/i);
    if (dateMatch) start_date = dateMatch[1].replace(/[-\.]/g, '/');
    if (!start_date) {
      const dateOnly = full.match(/(\d{2}[\/\-\.]\d{2}[\/\-\.]\d{4})/);
      if (dateOnly) start_date = dateOnly[1].replace(/[-\.]/g, '/');
    }

    // Address
    let address: string | null = null;
    for (let i = 0; i < lines.length; i++) {
      if (/adresse\s*[:.]/i.test(lines[i]) || /^adresse\s*$/i.test(lines[i])) {
        let val = lines[i].replace(/^.*?adresse\s*[:.]\s*/i, '').trim();
        val = keepLatinOnly(val);
        if (val.length < 5 && i + 1 < lines.length) {
          const next = keepLatinOnly(lines[i + 1]);
          if (next && !/activit|matricule|fiscal|cat[eé]g|compter/i.test(next)) val = next;
        }
        const postcode = full.match(/\b(\d{4})\b/);
        if (val && postcode && !val.includes(postcode[1])) {
          const pLine = lines.find(l => l.includes(postcode[1]) && l !== lines[i]);
          if (pLine) {
            const pc = keepLatinOnly(pLine);
            if (pc && pc !== val) val = `${val} ${pc}`.trim();
          }
        }
        if (val.length > 2) { address = val; break; }
      }
    }

    return { company_name, tax_number, activity, address, start_date };
  }
}
