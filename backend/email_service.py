"""Modular transactional email service for Verity (Gmail SMTP primary + Resend ready)."""

import html
import logging
import os
import smtplib
import ssl
import time
from email.mime.multipart import MIMEMultipart
from email.mime.text import MIMEText
from email.utils import formataddr
from pathlib import Path
from typing import Any, Dict, Optional

import requests
from dotenv import load_dotenv

BASE_DIR = Path(__file__).resolve().parent
logger = logging.getLogger("verity.email")
_LAST_EMAIL_ERROR = ""


def _mask_email(addr: str) -> str:
    clean = str(addr or "").strip()
    if "@" not in clean:
        return "***"
    local, domain = clean.split("@", 1)
    prefix = local[:2] if len(local) >= 2 else local[:1]
    return f"{prefix}***@{domain}"


def get_last_email_error() -> str:
    """Return the most recent email delivery error message (empty if last send succeeded)."""
    return _LAST_EMAIL_ERROR


def _build_ssl_context() -> ssl.SSLContext:
    """Build a TLS context using certifi CA bundle when available for macOS venv compatibility."""
    try:
        import certifi  # type: ignore

        return ssl.create_default_context(cafile=certifi.where())
    except ImportError:
        return ssl.create_default_context()


def _get_email_config() -> Dict[str, Any]:
    """Load email configuration dynamically from backend/.env so edits apply without restarts."""
    load_dotenv(dotenv_path=Path(__file__).resolve().parent / ".env", override=True)
    port_raw = (os.getenv("SMTP_PORT") or "587").strip()
    try:
        smtp_port = int(port_raw)
    except ValueError:
        smtp_port = 587

    return {
        "provider": (os.getenv("EMAIL_PROVIDER") or ("resend" if (os.getenv("RESEND_API_KEY") or "").strip() else "smtp")).strip().lower(),
        "smtp_host": (os.getenv("SMTP_HOST") or "smtp.gmail.com").strip(),
        "smtp_port": smtp_port,
        "smtp_user": (os.getenv("SMTP_USER") or "").strip(),
        "smtp_pass": (os.getenv("SMTP_PASS") or "").replace(" ", "").strip(),
        "from_name": (os.getenv("EMAIL_FROM_NAME") or "Verity").strip(),
        "frontend_url": (
            os.getenv("APP_BASE_URL")
            or os.getenv("FRONTEND_URL")
            or "http://localhost:5173"
        ).strip().rstrip("/"),
        "resend_api_key": (os.getenv("RESEND_API_KEY") or "").strip(),
        "resend_from_email": (os.getenv("EMAIL_FROM") or os.getenv("RESEND_FROM_EMAIL") or "").strip(),
        "https_relay_url": (os.getenv("HTTPS_EMAIL_RELAY_URL") or "").strip(),
    }


def _send_via_https_relay(
    relay_url: str,
    *,
    to_email: str,
    subject: str,
    html_body: str,
    text_body: str,
    from_name: str,
) -> bool:
    """Send email over HTTPS (port 443) via Google Apps Script or webhook relay."""
    global _LAST_EMAIL_ERROR
    if not relay_url:
        _LAST_EMAIL_ERROR = "HTTPS_EMAIL_RELAY_URL is not configured."
        return False
    t0 = time.monotonic()
    try:
        resp = requests.post(
            relay_url,
            json={
                "to_email": to_email,
                "subject": subject,
                "html_body": html_body,
                "text_body": text_body,
                "from_name": from_name,
            },
            allow_redirects=True,
            timeout=12,
        )
        elapsed_s = time.monotonic() - t0
        if resp.status_code >= 400:
            _LAST_EMAIL_ERROR = f"HTTPS relay HTTP {resp.status_code}: {resp.text[:220]}"
            try:
                from monitor import log_api_key_failure

                log_api_key_failure(
                    provider="EmailRelay",
                    key_env_name="HTTPS_EMAIL_RELAY_URL",
                    stage_location="email_service.py:_send_via_https_relay",
                    reason=f"HTTP {resp.status_code}",
                    http_status=resp.status_code,
                )
            except Exception:
                pass
            logger.warning(_LAST_EMAIL_ERROR)
            logging.getLogger("uvicorn.error").warning("[Email Delivery: HTTPS Relay FAILED (%s) in %.2fs]", resp.status_code, elapsed_s)
            return False
        try:
            body_json = resp.json()
            if isinstance(body_json, dict) and body_json.get("error"):
                _LAST_EMAIL_ERROR = f"HTTPS relay error: {body_json.get('error')}"
                logger.warning(_LAST_EMAIL_ERROR)
                return False
        except ValueError:
            pass
        masked_to = _mask_email(to_email)
        logger.info("Sent %r email to %s via HTTPS relay (HTTP %s, %.2fs)", subject, masked_to, resp.status_code, elapsed_s)
        logging.getLogger("uvicorn").info(
            "[Email Delivery: HTTPS Relay | HTTP %s | to=%s | latency=%.2fs]",
            resp.status_code,
            masked_to,
            elapsed_s,
        )
        return True
    except Exception as exc:
        _LAST_EMAIL_ERROR = f"HTTPS relay {type(exc).__name__}: {exc}"
        try:
            from monitor import log_api_key_failure

            log_api_key_failure(
                provider="EmailRelay",
                key_env_name="HTTPS_EMAIL_RELAY_URL",
                stage_location="email_service.py:_send_via_https_relay",
                reason=type(exc).__name__,
            )
        except Exception:
            pass
        logger.warning("HTTPS relay email failed for %s: %s", _mask_email(to_email), _LAST_EMAIL_ERROR)
        return False


def _render_verity_email_shell(
    *,
    eyebrow: str,
    headline: str,
    body_html: str,
    cta_label: str,
    cta_url: str,
    footer_note: str,
) -> str:
    """Wrap email content in Verity's dark editorial HTML shell."""
    safe_eyebrow = html.escape(eyebrow)
    safe_headline = html.escape(headline)
    safe_cta_label = html.escape(cta_label)
    safe_cta_url = html.escape(cta_url, quote=True)
    safe_footer = html.escape(footer_note)

    return f"""<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>{safe_headline}</title>
</head>
<body style="margin:0;padding:0;background-color:#050507;color:#F4F4F6;font-family:-apple-system,BlinkMacSystemFont,'Inter','Segoe UI',Roboto,sans-serif;-webkit-font-smoothing:antialiased;">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="background-color:#050507;padding:40px 16px;">
    <tr>
      <td align="center">
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="max-width:580px;background-color:#0A0A0C;border:1px solid #232329;border-radius:18px;overflow:hidden;">
          <!-- Top Brand Header -->
          <tr>
            <td style="padding:28px 32px 20px 32px;border-bottom:1px solid #1C1C22;">
              <table role="presentation" cellspacing="0" cellpadding="0" border="0">
                <tr>
                  <td style="width:36px;height:36px;background-color:#FFFFFF;border-radius:10px;text-align:center;vertical-align:middle;font-weight:700;font-size:18px;color:#090A0F;letter-spacing:-0.03em;">
                    V
                  </td>
                  <td style="padding-left:12px;font-size:17px;font-weight:600;color:#F4F4F6;letter-spacing:-0.01em;">
                    Verity
                  </td>
                </tr>
              </table>
            </td>
          </tr>

          <!-- Main Content -->
          <tr>
            <td style="padding:32px;">
              <div style="display:inline-block;padding:5px 11px;border-radius:999px;border:1px solid #2A2A34;background-color:#13131A;font-family:'JetBrains Mono',ui-monospace,SFMono-Regular,Menlo,monospace;font-size:10.5px;letter-spacing:0.12em;text-transform:uppercase;color:#A5B4FC;margin-bottom:18px;">
                {safe_eyebrow}
              </div>

              <h1 style="margin:0 0 16px 0;font-family:Georgia,'Times New Roman',serif;font-size:28px;line-height:1.2;font-weight:500;color:#F4F4F6;letter-spacing:-0.02em;">
                {safe_headline}
              </h1>

              <div style="font-size:15px;line-height:1.65;color:#B4B4BE;">
                {body_html}
              </div>

              <div style="margin-top:28px;">
                <a href="{safe_cta_url}" style="display:inline-block;padding:12px 24px;border-radius:999px;background-color:#FFFFFF;color:#090A0F;font-size:13.5px;font-weight:600;text-decoration:none;letter-spacing:-0.01em;">
                  {safe_cta_label} &rarr;
                </a>
              </div>
            </td>
          </tr>

          <!-- Footer -->
          <tr>
            <td style="padding:20px 32px;border-top:1px solid #1C1C22;background-color:#08080A;">
              <p style="margin:0;font-size:12px;line-height:1.5;color:#71717A;">
                {safe_footer}
              </p>
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>"""


class EmailProvider:
    """Adapter interface for transactional email providers (Resend primary, SES slot, dev SMTP fallback)."""

    name: str = "base"

    def send(
        self,
        *,
        to_email: str,
        subject: str,
        html_body: str,
        text_body: str,
        cfg: Dict[str, Any],
    ) -> bool:
        raise NotImplementedError


class ResendProvider(EmailProvider):
    """Primary production email adapter using Resend API (webhook-ready)."""

    name = "resend"

    def send(
        self,
        *,
        to_email: str,
        subject: str,
        html_body: str,
        text_body: str,
        cfg: Dict[str, Any],
    ) -> bool:
        global _LAST_EMAIL_ERROR
        api_key = cfg["resend_api_key"]
        from_email = cfg["resend_from_email"] or cfg["smtp_user"]
        if not api_key or not from_email:
            _LAST_EMAIL_ERROR = "Resend credentials (RESEND_API_KEY / EMAIL_FROM) are missing."
            logger.warning("%s Skipping email to %s", _LAST_EMAIL_ERROR, _mask_email(to_email))
            return False
        try:
            import resend  # type: ignore

            resend.api_key = api_key
            resend.Emails.send(
                {
                    "from": f"{cfg['from_name']} <{from_email}>",
                    "to": [to_email],
                    "subject": subject,
                    "html": html_body,
                    "text": text_body,
                }
            )
            return True
        except ImportError:
            pass
        except Exception as exc:
            _LAST_EMAIL_ERROR = f"Resend SDK {type(exc).__name__}: {exc}"
            logger.warning("Resend SDK email failed for %s: %s", _mask_email(to_email), _LAST_EMAIL_ERROR)
            return False

        try:
            resp = requests.post(
                "https://api.resend.com/emails",
                headers={
                    "Authorization": f"Bearer {api_key}",
                    "Content-Type": "application/json",
                },
                json={
                    "from": f"{cfg['from_name']} <{from_email}>",
                    "to": [to_email],
                    "subject": subject,
                    "html": html_body,
                    "text": text_body,
                },
                timeout=15,
            )
            if resp.status_code >= 400:
                _LAST_EMAIL_ERROR = f"Resend HTTP {resp.status_code}: {resp.text[:220]}"
                logger.warning(_LAST_EMAIL_ERROR)
                return False
            return True
        except Exception as exc:
            _LAST_EMAIL_ERROR = f"{type(exc).__name__}: {exc}"
            logger.warning("Resend email failed for %s: %s", _mask_email(to_email), _LAST_EMAIL_ERROR)
            return False


class SesProvider(EmailProvider):
    """Reserved adapter slot for future Amazon SES migration."""

    name = "ses"

    def send(
        self,
        *,
        to_email: str,
        subject: str,
        html_body: str,
        text_body: str,
        cfg: Dict[str, Any],
    ) -> bool:
        global _LAST_EMAIL_ERROR
        _LAST_EMAIL_ERROR = "Amazon SES provider slot is not yet activated; set EMAIL_PROVIDER=resend."
        logger.warning(_LAST_EMAIL_ERROR)
        return False


def get_email_provider(provider_name: str) -> Optional[EmailProvider]:
    clean = (provider_name or "").strip().lower()
    if clean == "resend":
        return ResendProvider()
    if clean == "ses":
        return SesProvider()
    return None


def send_email(
    *,
    to_email: str,
    subject: str,
    html_body: str,
    text_body: str,
) -> bool:
    """
    Send a multipart HTML + plain-text email via EmailProvider adapter
    (Resend primary in production, SES slot, dev SMTP / HTTPS relay fallback).
    """
    global _LAST_EMAIL_ERROR
    _LAST_EMAIL_ERROR = ""
    clean_to = (to_email or "").strip()
    if not clean_to or "@" not in clean_to:
        _LAST_EMAIL_ERROR = f"Invalid recipient email: {to_email!r}"
        logger.warning("Skipping email send: %s", _LAST_EMAIL_ERROR)
        return False

    cfg = _get_email_config()
    provider = cfg["provider"]
    relay_url = cfg["https_relay_url"]

    adapter = get_email_provider(provider)
    if adapter is not None:
        return adapter.send(
            to_email=clean_to,
            subject=subject,
            html_body=html_body,
            text_body=text_body,
            cfg=cfg,
        )

    if provider == "https_relay":
        return _send_via_https_relay(
            relay_url,
            to_email=clean_to,
            subject=subject,
            html_body=html_body,
            text_body=text_body,
            from_name=cfg["from_name"],
        )

    # Default: Gmail SMTP with STARTTLS on port 587 (4.0s timeout + 465 SSL + HTTPS relay fallback)
    smtp_user = cfg["smtp_user"]
    smtp_pass = cfg["smtp_pass"]
    if not smtp_user or not smtp_pass:
        if relay_url:
            return _send_via_https_relay(
                relay_url,
                to_email=clean_to,
                subject=subject,
                html_body=html_body,
                text_body=text_body,
                from_name=cfg["from_name"],
            )
        _LAST_EMAIL_ERROR = "SMTP credentials (SMTP_USER / SMTP_PASS) are missing in backend/.env."
        logger.warning("%s Skipping email to %s", _LAST_EMAIL_ERROR, _mask_email(clean_to))
        return False

    msg = MIMEMultipart("alternative")
    msg["Subject"] = subject
    msg["From"] = formataddr((cfg["from_name"], smtp_user))
    msg["To"] = clean_to
    msg.attach(MIMEText(text_body, "plain", "utf-8"))
    msg.attach(MIMEText(html_body, "html", "utf-8"))

    t0 = time.monotonic()
    try:
        context = _build_ssl_context()
        if cfg["smtp_port"] == 465:
            with smtplib.SMTP_SSL(cfg["smtp_host"], 465, timeout=4.0, context=context) as server:
                server.ehlo()
                server.login(smtp_user, smtp_pass)
                server.sendmail(smtp_user, [clean_to], msg.as_string())
        else:
            try:
                with smtplib.SMTP(cfg["smtp_host"], cfg["smtp_port"], timeout=4.0) as server:
                    server.ehlo()
                    server.starttls(context=context)
                    server.ehlo()
                    server.login(smtp_user, smtp_pass)
                    server.sendmail(smtp_user, [clean_to], msg.as_string())
            except (TimeoutError, OSError) as port_exc:
                logger.warning("SMTP port %s failed (%s); falling back to SSL port 465.", cfg["smtp_port"], port_exc)
                with smtplib.SMTP_SSL(cfg["smtp_host"], 465, timeout=4.0, context=context) as server:
                    server.ehlo()
                    server.login(smtp_user, smtp_pass)
                    server.sendmail(smtp_user, [clean_to], msg.as_string())
        elapsed_s = time.monotonic() - t0
        masked_to = _mask_email(clean_to)
        logger.info("Sent %r email to %s via SMTP (%.2fs)", subject, masked_to, elapsed_s)
        logging.getLogger("uvicorn").info(
            "[Email Delivery: SMTP | to=%s | latency=%.2fs]",
            masked_to,
            elapsed_s,
        )
        return True
    except (TimeoutError, OSError) as net_exc:
        if relay_url:
            logger.warning("Direct SMTP timed out (%s); falling back to HTTPS_EMAIL_RELAY_URL.", net_exc)
            return _send_via_https_relay(
                relay_url,
                to_email=clean_to,
                subject=subject,
                html_body=html_body,
                text_body=text_body,
                from_name=cfg["from_name"],
            )
        _LAST_EMAIL_ERROR = f"{type(net_exc).__name__}: {net_exc}"
        logger.warning("SMTP email failed for %s: %s", _mask_email(clean_to), _LAST_EMAIL_ERROR)
        return False
    except Exception as exc:
        _LAST_EMAIL_ERROR = f"{type(exc).__name__}: {exc}"
        logger.warning("SMTP email failed for %s: %s", _mask_email(clean_to), _LAST_EMAIL_ERROR)
        return False


def send_otp_verification_email(to_email: str, user_name: str, otp_code: str) -> bool:
    """Send Verity's branded 6-digit OTP verification + welcome email."""
    cfg = _get_email_config()
    frontend_url = cfg["frontend_url"]
    display_name = (user_name or "").strip() or to_email.split("@")[0]
    safe_name = html.escape(display_name)
    safe_otp = html.escape((otp_code or "").strip())

    subject = f"Verify your Verity account — Code: {safe_otp}"
    body_html = f"""
      <p style="margin:0 0 16px 0;color:#E4E4E7;">Hi {safe_name},</p>
      <p style="margin:0 0 18px 0;">
        Welcome to Verity. Enter the 6-digit verification code below to activate your account and start auditing Reels, YouTube videos, Reddit threads, and X posts:
      </p>
      <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="background-color:#111115;border:1px solid #232329;border-radius:14px;margin-bottom:18px;">
        <tr>
          <td align="center" style="padding:22px 18px;">
            <div style="font-family:'JetBrains Mono',ui-monospace,SFMono-Regular,Menlo,monospace;font-size:10px;letter-spacing:0.16em;text-transform:uppercase;color:#A1A1AA;margin-bottom:8px;">
              6-DIGIT VERIFICATION CODE
            </div>
            <div style="font-family:'JetBrains Mono',ui-monospace,SFMono-Regular,Menlo,monospace;font-size:32px;font-weight:700;letter-spacing:0.28em;color:#F4F4F6;">
              {safe_otp}
            </div>
          </td>
        </tr>
      </table>
      <p style="margin:0;font-size:13px;color:#A1A1AA;">
        If you did not request this account, you can safely ignore this email.
      </p>
    """

    text_body = (
        f"Hi {display_name},\n\n"
        f"Welcome to Verity! Your 6-digit verification code is: {otp_code}\n\n"
        f"Open Verity: {frontend_url}\n"
    )

    html_body = _render_verity_email_shell(
        eyebrow="VERITY · VERIFY EMAIL",
        headline="Confirm your Verity account.",
        body_html=body_html,
        cta_label="Open Verity",
        cta_url=frontend_url,
        footer_note="You received this verification code because you signed up for Verity.",
    )

    return send_email(
        to_email=to_email,
        subject=subject,
        html_body=html_body,
        text_body=text_body,
    )


def send_welcome_email(to_email: str, user_name: str = "") -> bool:
    """Send Verity's branded dark-mode welcome email after user signup."""
    cfg = _get_email_config()
    frontend_url = cfg["frontend_url"]
    display_name = (user_name or "").strip() or to_email.split("@")[0]
    safe_name = html.escape(display_name)

    subject = "Welcome to Verity — Your multimodal truth engine is ready"
    body_html = f"""
      <p style="margin:0 0 16px 0;color:#E4E4E7;">Hi {safe_name},</p>
      <p style="margin:0 0 18px 0;">
        Your Verity workspace is live. Paste any social link or upload raw media to strip away the script and see what is actually real:
      </p>
      <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="background-color:#111115;border:1px solid #232329;border-radius:12px;">
        <tr>
          <td style="padding:16px 18px;font-size:13.5px;line-height:1.6;color:#D4D4D8;">
            <div style="margin-bottom:8px;"><strong style="color:#F4F4F6;">4-Platform Coverage:</strong> Instagram Reels &amp; Carousels, YouTube videos, Reddit threads, and X posts.</div>
            <div style="margin-bottom:8px;"><strong style="color:#F4F4F6;">Promo &amp; Sponsor Forensics:</strong> Exact promotional share %, sponsor windows, and undisclosed affiliate traps.</div>
            <div><strong style="color:#F4F4F6;">AI Slop &amp; Live Fact-Checks:</strong> Separates pure synthetic filler from verified claims backed by real-time web evidence.</div>
          </td>
        </tr>
      </table>
    """

    text_body = (
        f"Hi {display_name},\n\n"
        "Welcome to Verity — Your multimodal truth engine is ready.\n\n"
        "Paste any Instagram Reel, YouTube video, Reddit thread, or X post to expose hidden sponsors, "
        "AI slop, and live web fact-checks.\n\n"
        f"Open Verity: {frontend_url}\n"
    )

    html_body = _render_verity_email_shell(
        eyebrow="VERITY · ACCOUNT ACTIVE",
        headline="Your multimodal truth engine is ready.",
        body_html=body_html,
        cta_label="Open Verity",
        cta_url=frontend_url,
        footer_note="You received this email because you signed up for Verity.",
    )

    return send_email(
        to_email=to_email,
        subject=subject,
        html_body=html_body,
        text_body=text_body,
    )


def send_pro_subscription_email(
    to_email: str,
    user_name: str = "",
    plan_name: str = "Verity Pro",
    amount_paid: str = "",
    billing_cycle: str = "Monthly",
    invoice_id: str = "",
) -> bool:
    """Send Verity Pro activation and receipt email."""
    cfg = _get_email_config()
    frontend_url = cfg["frontend_url"]
    display_name = (user_name or "").strip() or to_email.split("@")[0]
    safe_name = html.escape(display_name)
    safe_plan = html.escape(plan_name or "Verity Pro")
    safe_cycle = html.escape(billing_cycle or "Monthly")
    safe_amount = html.escape(amount_paid or "Active")
    safe_invoice = html.escape(invoice_id or "—")

    subject = f"{plan_name} is active — Unlimited forensic audits unlocked"
    body_html = f"""
      <p style="margin:0 0 16px 0;color:#E4E4E7;">Hi {safe_name},</p>
      <p style="margin:0 0 18px 0;">
        Thank you for upgrading to <strong style="color:#F4F4F6;">{safe_plan}</strong>. Unlimited follow-up interrogations, priority multimodal audits, and full dossier exports are now unlocked on your account.
      </p>
      <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="background-color:#111115;border:1px solid #232329;border-radius:12px;">
        <tr>
          <td style="padding:16px 18px;font-size:13.5px;color:#D4D4D8;">
            <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0">
              <tr>
                <td style="padding:4px 0;color:#71717A;">Plan</td>
                <td align="right" style="padding:4px 0;color:#F4F4F6;font-weight:600;">{safe_plan} ({safe_cycle})</td>
              </tr>
              <tr>
                <td style="padding:4px 0;color:#71717A;">Amount</td>
                <td align="right" style="padding:4px 0;color:#F4F4F6;font-weight:600;">{safe_amount}</td>
              </tr>
              <tr>
                <td style="padding:4px 0;color:#71717A;">Reference</td>
                <td align="right" style="padding:4px 0;font-family:'JetBrains Mono',monospace;color:#A1A1AA;">{safe_invoice}</td>
              </tr>
            </table>
          </td>
        </tr>
      </table>
    """

    text_body = (
        f"Hi {display_name},\n\n"
        f"Your {plan_name} ({billing_cycle}) subscription is active.\n"
        f"Amount: {amount_paid or 'Active'}\n"
        f"Reference: {invoice_id or '-'}\n\n"
        f"Launch Verity: {frontend_url}\n"
    )

    html_body = _render_verity_email_shell(
        eyebrow="VERITY PRO · SUBSCRIPTION ACTIVE",
        headline="Unlimited forensic audits unlocked.",
        body_html=body_html,
        cta_label="Launch Verity Pro",
        cta_url=frontend_url,
        footer_note="Keep this receipt for your records. Reply to this email if you need billing support.",
    )

    return send_email(
        to_email=to_email,
        subject=subject,
        html_body=html_body,
        text_body=text_body,
    )
