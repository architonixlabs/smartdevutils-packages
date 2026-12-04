// Ported from the website's SecretScannerService (SmartDevUtils.Client core/services/secret-scanner.service.ts).
// Plain class, no Angular. scan() also returns the findings (redacted values only) as data.

/** The website's ToolResult shape, plus the findings. */
export interface ScanResult {
  success: boolean;
  output: string;
  error?: string | null;
  findings?: SecretMatch[];
}

export interface SecretMatch {
  type: string;
  line: number;
  redacted: string;
  severity: 'CRITICAL' | 'HIGH' | 'MEDIUM';
  recommendation: string;
}

interface PatternDef {
  type: string;
  regex: RegExp;
  severity: 'CRITICAL' | 'HIGH' | 'MEDIUM';
  recommendation: string;
}

export class SecretScannerService {

  private readonly PATTERNS: PatternDef[] = [
    {
      type: 'AWS Access Key ID',
      regex: /AKIA[0-9A-Z]{16}/g,
      severity: 'CRITICAL',
      recommendation: 'Revoke this AWS access key immediately in the IAM console and rotate credentials.',
    },
    {
      type: 'AWS Secret Access Key',
      regex: /(?:aws_secret(?:_access_key)?|AWS_SECRET(?:_ACCESS_KEY)?)\s*[:=]\s*['"]?([A-Za-z0-9/+]{40})['"]?/gi,
      severity: 'CRITICAL',
      recommendation: 'Revoke this AWS secret access key immediately and rotate credentials.',
    },
    {
      type: 'GitHub Personal Access Token (classic)',
      regex: /ghp_[A-Za-z0-9]{36}/g,
      severity: 'CRITICAL',
      recommendation: 'Revoke this GitHub PAT at github.com/settings/tokens immediately.',
    },
    {
      type: 'GitHub Fine-Grained PAT',
      regex: /github_pat_[A-Za-z0-9_]{82}/g,
      severity: 'CRITICAL',
      recommendation: 'Revoke this GitHub fine-grained PAT immediately.',
    },
    {
      // OPENAI_API_KEY, x-api-key, apiKey ...
      type: 'Generic API Key',
      regex: /api[_-]?key['"]?\s*[:=]\s*['"]?([A-Za-z0-9_\-.]{16,})['"]?/gi,
      severity: 'HIGH',
      recommendation: 'Rotate this API key and store it in a secrets manager (e.g. HashiCorp Vault, AWS Secrets Manager).',
    },
    {
      type: 'JWT Token',
      regex: /eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/g,
      severity: 'HIGH',
      recommendation: 'Invalidate this JWT token and do not commit tokens to source control.',
    },
    {
      type: 'OpenAI API Key',
      regex: /sk-(?:proj|svcacct|admin)-[A-Za-z0-9_-]{20,}|sk-[A-Za-z0-9]{20}T3BlbkFJ[A-Za-z0-9]{20}/g,
      severity: 'CRITICAL',
      recommendation: 'Revoke this OpenAI key at platform.openai.com/api-keys and create a new one.',
    },
    {
      type: 'Anthropic API Key',
      regex: /sk-ant-[A-Za-z0-9_-]{20,}/g,
      severity: 'CRITICAL',
      recommendation: 'Revoke this Anthropic key in the Claude Console (API keys) and create a new one.',
    },
    {
      type: 'GitLab Personal Access Token',
      regex: /glpat-[A-Za-z0-9_-]{20,}/g,
      severity: 'CRITICAL',
      recommendation: 'Revoke this GitLab token under User Settings > Access Tokens.',
    },
    {
      type: 'Docker Hub Access Token',
      regex: /dckr_pat_[A-Za-z0-9_-]{20,}/g,
      severity: 'CRITICAL',
      recommendation: 'Revoke this token at hub.docker.com > Account Settings > Personal access tokens.',
    },
    {
      type: 'HashiCorp Vault Token',
      regex: /\bhv[sbr]\.[A-Za-z0-9_-]{24,}/g,
      severity: 'CRITICAL',
      recommendation: 'Revoke this token (vault token revoke) and issue a short-lived one to the workload instead.',
    },
    {
      type: 'Slack Webhook URL',
      regex: /https:\/\/hooks\.slack\.com\/(?:services|workflows|triggers)\/[A-Za-z0-9_/-]{20,}/g,
      severity: 'HIGH',
      recommendation: 'Anyone with this URL can post to the channel. Regenerate the webhook in the Slack app settings.',
    },
    {
      type: 'Discord Webhook URL',
      regex: /https:\/\/(?:ptb\.|canary\.)?discord(?:app)?\.com\/api\/webhooks\/\d+\/[A-Za-z0-9_-]{20,}/g,
      severity: 'HIGH',
      recommendation: 'Anyone with this URL can post to the channel. Delete the webhook in the Discord channel settings and create a new one.',
    },
    {
      type: 'GCP Service Account Private Key',
      regex: /"private_key"\s*:\s*"-----BEGIN (?:RSA )?PRIVATE KEY-----/g,
      severity: 'CRITICAL',
      recommendation: 'Delete this service account key in Google Cloud Console > IAM > Service Accounts > Keys, and use workload identity instead of key files.',
    },
    {
      type: 'GCP Service Account JSON',
      regex: /"type"\s*:\s*"service_account"/g,
      severity: 'HIGH',
      recommendation: 'This is a Google Cloud service account key file. Keep it out of source control; delete the key if it was committed.',
    },
    {
      type: 'Azure Storage Account Key',
      regex: /AccountKey=([A-Za-z0-9+/]{40,}={0,2})/g,
      severity: 'CRITICAL',
      recommendation: 'Rotate this storage account key in the Azure portal (Access keys) and prefer Entra ID / managed identity.',
    },
    {
      type: 'Azure SAS Token Signature',
      regex: /[?&;]sig=([A-Za-z0-9%+/=]{20,})/g,
      severity: 'HIGH',
      recommendation: 'Revoke this SAS (rotate the signing key or delete its stored access policy) and issue short-lived SAS tokens.',
    },
    {
      type: 'Private Key Block',
      regex: /-----BEGIN (?:RSA |EC |DSA |OPENSSH |ENCRYPTED |PGP )?PRIVATE KEY(?: BLOCK)?-----/g,
      severity: 'CRITICAL',
      recommendation: 'Revoke and regenerate this private key immediately. Never commit private keys to source control.',
    },
    {
      type: 'Slack Token',
      regex: /xox[baprs]-[0-9A-Za-z-]{10,}/g,
      severity: 'CRITICAL',
      recommendation: 'Revoke this Slack token at api.slack.com/apps immediately.',
    },
    {
      type: 'Stripe Live Secret Key',
      regex: /sk_live_[0-9a-zA-Z]{24}/g,
      severity: 'CRITICAL',
      recommendation: 'Revoke this Stripe live secret key in your Stripe dashboard immediately.',
    },
    {
      type: 'Stripe Live Publishable Key',
      regex: /pk_live_[0-9a-zA-Z]{24}/g,
      severity: 'HIGH',
      recommendation: 'While publishable keys are less sensitive, rotate this key in your Stripe dashboard.',
    },
    {
      type: 'SendGrid API Key',
      regex: /SG\.[A-Za-z0-9_-]{22}\.[A-Za-z0-9_-]{43}/g,
      severity: 'CRITICAL',
      recommendation: 'Revoke this SendGrid API key immediately in your SendGrid account settings.',
    },
    {
      type: 'Google API Key',
      regex: /AIza[0-9A-Za-z_-]{35}/g,
      severity: 'HIGH',
      recommendation: 'Restrict or regenerate this key in Google Cloud Console > APIs & Services > Credentials.',
    },
    {
      type: 'GitHub OAuth / App Token',
      regex: /gh[ousr]_[A-Za-z0-9]{36}/g,
      severity: 'CRITICAL',
      recommendation: 'Revoke this GitHub token immediately.',
    },
    {
      type: 'npm Access Token',
      regex: /npm_[A-Za-z0-9]{36}/g,
      severity: 'CRITICAL',
      recommendation: 'Revoke this token at npmjs.com > Access Tokens.',
    },
    {
      // password, DB_PASSWORD, dbPassword, SMTP_PASSWD, passphrase ...
      type: 'Generic Password',
      regex: /\b[\w.-]*?(?:password|passwd|passphrase)['"]?\s*[:=]\s*['"]?([^\s'"]{6,})['"]?/gi,
      severity: 'HIGH',
      recommendation: 'Remove hardcoded passwords and use environment variables or a secrets manager.',
    },
    {
      // DB_PASS, redis.pass, pwd ... ("pass" only as a whole key segment, so bypass= / compass= do not match)
      type: 'Generic Password',
      regex: /\b(?:[\w.-]*[_.-])?(?:pass|pwd)['"]?\s*[:=]\s*['"]?([^\s'"]{6,})['"]?/gi,
      severity: 'HIGH',
      recommendation: 'Remove hardcoded passwords and use environment variables or a secrets manager.',
    },
    {
      // Matches identifiers that contain "token": TOKEN, GITHUB_TOKEN, accessToken, api-token ...
      type: 'Generic Token',
      regex: /\b[\w.-]*?token[\w.-]*['"]?\s*[:=]\s*['"]?([A-Za-z0-9_\-./+]{16,})['"]?/gi,
      severity: 'HIGH',
      recommendation: 'Rotate this token and store it securely outside of source code.',
    },
    {
      // Matches identifiers that contain "secret": SECRET, CLIENT_SECRET, apiSecret ...
      type: 'Generic Secret',
      regex: /\b[\w.-]*?secret[\w.-]*['"]?\s*[:=]\s*['"]?([A-Za-z0-9_\-./+]{8,})['"]?/gi,
      severity: 'HIGH',
      recommendation: 'Rotate this secret and store it in a secrets manager.',
    },
    {
      type: 'Credentials in URL',
      regex: /\b[a-z][a-z0-9+.-]*:\/\/[^\s:@/'"]*:[^\s/'"]+@[^\s'"]+/gi,
      severity: 'CRITICAL',
      recommendation: 'Rotate the credentials embedded in this URL and load the URL from an environment variable.',
    },
    {
      type: 'MongoDB Connection String',
      regex: /mongodb(?:\+srv)?:\/\/[^:]+:[^@]+@[^\s'"]+/gi,
      severity: 'CRITICAL',
      recommendation: 'Rotate MongoDB credentials and use environment variables for connection strings.',
    },
    {
      type: 'PostgreSQL Connection String',
      regex: /postgres(?:ql)?:\/\/[^:]+:[^@]+@[^\s'"]+/gi,
      severity: 'CRITICAL',
      recommendation: 'Rotate PostgreSQL credentials and use environment variables for connection strings.',
    },
    {
      type: 'MySQL Connection String',
      regex: /mysql:\/\/[^:]+:[^@]+@[^\s'"]+/gi,
      severity: 'CRITICAL',
      recommendation: 'Rotate MySQL credentials and use environment variables for connection strings.',
    },
    {
      type: 'IP Address in Config Context',
      regex: /(?:host|server|endpoint|ip)\s*[:=]\s*['"]?(\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3})['"]?/gi,
      severity: 'MEDIUM',
      recommendation: 'Avoid hardcoding IP addresses. Use configuration files or environment variables.',
    },
    {
      type: 'Base64-Encoded Credential',
      regex: /(?:auth|credential|key)\s*[:=]\s*['"]?([A-Za-z0-9+/]{32,}={0,2})['"]?/gi,
      severity: 'MEDIUM',
      recommendation: 'Investigate this base64-encoded value — it may contain credentials. Store secrets securely.',
    },
  ];

  /**
   * A value that is already a mask, not a credential: a redaction tag such as [SECRET] or [REDACTED] (what the Log
   * Redactor writes), a run of asterisks, or <redacted>. Scanning a redacted log must not report its own placeholders.
   */
  static isPlaceholder(value: string): boolean {
    const v = value.trim();
    return /^\[[A-Z_ ]+\]$/.test(v) || /^\*{3,}$/.test(v) || /^<\s*redacted\s*>$/i.test(v);
  }

  /** A reference to where the secret lives, not the secret: ${DB_PASSWORD}, $DB_PASSWORD, {{ vault }}, process.env.X. */
  static isReference(value: string): boolean {
    return /^(?:\$\{?[A-Za-z_]|\{\{|%\(|process\.env\b|os\.environ\b|env\()/.test(value.trim());
  }

  scan(text: string): ScanResult {
    try {
      if (!text.trim()) {
        return { success: false, output: '', error: 'No text provided to scan.' };
      }

      const lines = text.split(/\r?\n/);
      const found: (SecretMatch & { raw: string; order: number })[] = [];

      this.PATTERNS.forEach((pattern, order) => {
        for (let lineIdx = 0; lineIdx < lines.length; lineIdx++) {
          const line = lines[lineIdx];
          pattern.regex.lastIndex = 0;
          let match: RegExpExecArray | null;
          while ((match = pattern.regex.exec(line)) !== null) {
            const rawValue = match[1] ?? match[0];
            if (SecretScannerService.isPlaceholder(rawValue) || SecretScannerService.isReference(rawValue)) continue;
            found.push({
              type: pattern.type,
              line: lineIdx + 1,
              redacted: this.redact(rawValue),
              severity: pattern.severity,
              recommendation: pattern.recommendation,
              raw: rawValue,
              order,
            });
          }
        }
      });

      const severityOrder: Record<string, number> = { CRITICAL: 0, HIGH: 1, MEDIUM: 2 };
      found.sort((a, b) =>
        (severityOrder[a.severity] - severityOrder[b.severity]) || (a.line - b.line) || (a.order - b.order));

      // The same value is often hit by a specific and a generic pattern (e.g. Slack token
      // and "Generic Token"). Report it once, under the most severe / most specific type.
      const seen = new Set<string>();
      const matches: SecretMatch[] = [];
      for (const f of found) {
        const key = `${f.line}\u0000${f.raw}`;
        const overlaps = [...seen].some(k => {
          const [ln, raw] = k.split('\u0000');
          return Number(ln) === f.line && (raw.includes(f.raw) || f.raw.includes(raw));
        });
        if (overlaps) continue;
        seen.add(key);
        matches.push({ type: f.type, line: f.line, redacted: f.redacted, severity: f.severity, recommendation: f.recommendation });
      }

      const criticalCount = matches.filter(m => m.severity === 'CRITICAL').length;
      const highCount = matches.filter(m => m.severity === 'HIGH').length;
      const mediumCount = matches.filter(m => m.severity === 'MEDIUM').length;

      const outputLines: string[] = [
        'Secret & Credential Scan Report',
        '================================',
        '',
        `Total matches : ${matches.length}`,
        `  CRITICAL    : ${criticalCount}`,
        `  HIGH        : ${highCount}`,
        `  MEDIUM      : ${mediumCount}`,
        '',
      ];

      if (matches.length === 0) {
        outputLines.push(
          'No secrets or credentials detected.',
          '',
          'Note: Automated scanning cannot guarantee 100% detection.',
          'Always review your code manually before committing.',
        );
      } else {
        outputLines.push(
          'Findings:',
          '---------',
        );
        for (const m of matches) {
          outputLines.push(
            '',
            `[${m.severity}] ${m.type}`,
            `  Line        : ${m.line}`,
            `  Value       : ${m.redacted}`,
            `  Recommended : ${m.recommendation}`,
          );
        }
        outputLines.push(
          '',
          '---',
          'Action required: Rotate all flagged credentials immediately.',
          'Use .gitignore and pre-commit hooks (e.g. git-secrets, truffleHog) to prevent future leaks.',
        );
      }

      return { success: true, output: outputLines.join('\n'), findings: matches };
    } catch (err) {
      return { success: false, output: '', error: err instanceof Error ? err.message : String(err) };
    }
  }

  /** Reveal at most ~25% of the value so short secrets (passwords) are not mostly disclosed. */
  private redact(value: string): string {
    if (value.length < 8) return '****';
    if (value.length < 16) return `${value.slice(0, 2)}****`;
    return `${value.slice(0, 4)}****${value.slice(-2)}`;
  }
}
