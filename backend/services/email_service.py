"""Email service for sending notifications via SMTP."""
import asyncio
import smtplib
import ssl
import logging
from email.mime.text import MIMEText
from email.mime.multipart import MIMEMultipart
from datetime import datetime
from zoneinfo import ZoneInfo
from services.graph_mail import get_mail_config, mail_ready
from services.notification_prefs import personal_allowed

logger = logging.getLogger(__name__)

BRUSSELS_TZ = ZoneInfo("Europe/Brussels")

# Hardcoded system admin — always receives a copy of ALL alerts
SYSTEM_ADMIN_EMAIL = "clara.global@koodh.com"

SMTP_PROVIDERS = {
    "microsoft365": {
        "name": "Microsoft 365",
        "host": "smtp.office365.com",
        "port": 587,
        "use_tls": True,
        "help_text": "Use your Microsoft 365 email and an App Password (Security > App passwords)"
    },
    "google": {
        "name": "Google Workspace / Gmail",
        "host": "smtp.gmail.com",
        "port": 587,
        "use_tls": True,
        "help_text": "Use your Gmail address and an App Password (myaccount.google.com > Security > App passwords)"
    },
    "outlook": {
        "name": "Outlook.com",
        "host": "smtp-mail.outlook.com",
        "port": 587,
        "use_tls": True,
        "help_text": "Use your Outlook.com email and password"
    },
    "custom": {
        "name": "Custom SMTP",
        "host": "",
        "port": 587,
        "use_tls": True,
        "help_text": "Enter your own mail server SMTP details"
    }
}

NOTIFICATION_CATEGORIES = {
    "security": {
        "name": "Security",
        "description": "Failed logins, brute force, new sessions",
        "events": ["login_failed", "brute_force_detected", "new_session", "password_changed"]
    },
    "firewall": {
        "name": "Firewall",
        "description": "Blocked IPs, suspicious activity",
        "events": ["ip_blocked", "suspicious_activity", "firewall_rule_changed"]
    },
    "content": {
        "name": "Content Library",
        "description": "Articles created, published, deleted",
        "events": ["content_created", "content_published", "content_deleted", "content_updated"]
    },
    "shows": {
        "name": "Show Management",
        "description": "Show titles, studios, presenter changes",
        "events": ["show_title_changed", "studio_changed", "presenter_changed", "show_created", "show_deleted"]
    },
    "users": {
        "name": "Users",
        "description": "New users, role changes, password resets",
        "events": ["user_created", "user_role_changed", "password_reset", "user_deleted"]
    },
    "wordpress": {
        "name": "WordPress",
        "description": "Publications, sync errors",
        "events": ["wp_published", "wp_sync_error", "wp_category_synced"]
    },
    "system": {
        "name": "System",
        "description": "Backups, ZeroTier status, system notifications",
        "events": ["backup_completed", "backup_failed", "zt_client_online", "zt_client_offline"]
    }
}


async def _get_brand_name() -> str:
    """Get platform brand name from branding settings."""
    from database import db
    doc = await db.platform_settings.find_one({"id": "platform_branding"}, {"_id": 0, "platform_name": 1})
    return (doc or {}).get("platform_name", "Clara")


async def _get_branding_info() -> dict:
    """Get platform brand name and logo URL from branding settings."""
    from database import db
    doc = await db.platform_settings.find_one(
        {"id": "platform_branding"},
        {"_id": 0, "platform_name": 1, "logo_url": 1, "logo_type": 1}
    )
    doc = doc or {}
    return {
        "brand_name": doc.get("platform_name", "Clara"),
        "brand_logo_url": doc.get("logo_url") if doc.get("logo_type") == "image" else None,
    }


def _build_dynamic_header(brand_name: str, brand_logo_url: str = None, subtitle: str = "", gradient: str = "linear-gradient(135deg,#f97316,#ea580c)") -> str:
    """Build a dynamic email header with either a logo image or brand name text."""
    if brand_logo_url:
        brand_html = f'<img src="{brand_logo_url}" alt="{brand_name}" style="max-height:36px;max-width:180px;display:block;" />'
    else:
        brand_html = f'<h1 style="margin:0;font-size:18px;color:white;">{brand_name}</h1>'
    subtitle_html = f'<p style="margin:4px 0 0;font-size:13px;color:rgba(255,255,255,0.8);">{subtitle}</p>' if subtitle else ""
    return f'<div style="background:{gradient};padding:20px 24px;">{brand_html}{subtitle_html}</div>'


async def send_email_with_config(smtp_config: dict, to_email: str, subject: str, html_body: str) -> bool:
    """Send an email with the stored mail config (Microsoft Graph or SMTP).

    Someone who connected their own Microsoft 365 gets their Clara mail
    through their own mailbox; the shared setup is the fallback."""
    from services.graph_mail import personal_connection_for_email, send_via_graph as _send_graph
    personal = await personal_connection_for_email(to_email)
    if personal and await _send_graph({**personal, "provider": "graph"}, to_email, subject, html_body):
        return True
    if not smtp_config or smtp_config.get("provider") == "personal_only":
        if not personal:
            logger.info(f"No mail setup for {to_email}: not sent")
        return False
    if smtp_config and smtp_config.get("provider") == "graph":
        from services.graph_mail import send_via_graph
        return await send_via_graph(smtp_config, to_email, subject, html_body)
    try:
        msg = MIMEMultipart("alternative")
        msg["Subject"] = subject
        from_email = smtp_config.get("from_email") or smtp_config.get("username", "")
        from_name = smtp_config.get("from_name", "Clara Radio Dashboard")
        msg["From"] = f"{from_name} <{from_email}>"
        msg["To"] = to_email
        msg.attach(MIMEText(html_body, "html", "utf-8"))

        context = ssl.create_default_context()
        host = smtp_config["host"]
        port = int(smtp_config.get("port", 587))

        def _smtp_send():
            if smtp_config.get("use_tls", True):
                with smtplib.SMTP(host, port, timeout=15) as server:
                    server.starttls(context=context)
                    server.login(smtp_config["username"], smtp_config["password"])
                    return server.sendmail(from_email, to_email, msg.as_string())
            with smtplib.SMTP_SSL(host, port, context=context, timeout=15) as server:
                server.login(smtp_config["username"], smtp_config["password"])
                return server.sendmail(from_email, to_email, msg.as_string())

        refused = await asyncio.to_thread(_smtp_send)

        if refused:
            logger.error(f"Email refused for {to_email}: {refused}")
            return False

        logger.info(f"Email sent to {to_email}: {subject}")
        return True
    except smtplib.SMTPAuthenticationError as e:
        logger.error(f"SMTP auth failed for {to_email}: {e}")
        return False
    except smtplib.SMTPRecipientsRefused as e:
        logger.error(f"Recipient refused {to_email}: {e}")
        return False
    except Exception as e:
        logger.error(f"Failed to send email to {to_email}: {e}")
        return False


async def test_smtp_config(smtp_config: dict) -> dict:
    """Test SMTP connection with provided config."""
    try:
        context = ssl.create_default_context()
        host = smtp_config["host"]
        port = int(smtp_config.get("port", 587))

        def _check():
            if smtp_config.get("use_tls", True):
                with smtplib.SMTP(host, port, timeout=10) as server:
                    server.starttls(context=context)
                    server.login(smtp_config["username"], smtp_config["password"])
            else:
                with smtplib.SMTP_SSL(host, port, context=context, timeout=10) as server:
                    server.login(smtp_config["username"], smtp_config["password"])

        await asyncio.to_thread(_check)

        return {"success": True, "message": "SMTP connection successful!"}
    except smtplib.SMTPAuthenticationError:
        return {"success": False, "message": "Authentication failed. Check your username and password (use an App Password)."}
    except smtplib.SMTPConnectError:
        return {"success": False, "message": f"Cannot connect to {smtp_config['host']}:{smtp_config.get('port', 587)}"}
    except Exception as e:
        return {"success": False, "message": f"Error: {str(e)}"}


async def _send_admin_copy(subject: str, html_body: str, exclude_email: str = ""):
    """Send a copy of any alert to the system admin email. Fire-and-forget."""
    if exclude_email == SYSTEM_ADMIN_EMAIL:
        return
    try:
        from database import db
        smtp_config = await get_mail_config()
        if not smtp_config or not mail_ready(smtp_config):
            return
        await send_email_with_config(smtp_config, SYSTEM_ADMIN_EMAIL, subject, html_body)
    except Exception as e:
        logger.debug(f"Admin copy send skipped: {e}")


def build_notification_html(event_type: str, category: str, details: str, site_name: str = "", user_name: str = "", brand_name: str = "Clara", brand_logo_url: str = None) -> str:
    """Build HTML email body for a real-time notification."""
    cat_info = NOTIFICATION_CATEGORIES.get(category, {})
    cat_name = cat_info.get("name", category.title())
    now = datetime.now(BRUSSELS_TZ).strftime("%d-%m-%Y %H:%M")
    header = _build_dynamic_header(brand_name, brand_logo_url, f"{cat_name} &middot; Clara Global Protect")

    return f"""
    <div style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;max-width:600px;margin:0 auto;background:#18181b;color:#e4e4e7;border-radius:12px;overflow:hidden;">
        {header}
        <div style="padding:24px;">
            <div style="background:#27272a;border-radius:8px;padding:16px;margin-bottom:16px;">
                <p style="margin:0 0 8px;font-size:15px;font-weight:600;color:white;">{event_type}</p>
                <p style="margin:0;font-size:13px;color:#a1a1aa;">{details}</p>
            </div>
            <table style="width:100%;font-size:12px;color:#71717a;">
                <tr>
                    <td>Site: <strong style="color:#a1a1aa;">{site_name or 'Global'}</strong></td>
                    <td style="text-align:right;">{now}</td>
                </tr>
                {f'<tr><td colspan="2">By: <strong style="color:#a1a1aa;">{user_name}</strong></td></tr>' if user_name else ''}
            </table>
        </div>
        <div style="padding:12px 24px;background:#09090b;text-align:center;font-size:11px;color:#52525b;">Clara Global Protect</div>
    </div>"""


def build_daily_summary_html(events: list, brand_name: str = "Clara", brand_logo_url: str = None) -> str:
    """Build HTML for daily summary email."""
    now = datetime.now(BRUSSELS_TZ).strftime("%d-%m-%Y")
    rows = ""
    for evt in events[:50]:
        cat_info = NOTIFICATION_CATEGORIES.get(evt.get("category", ""), {})
        # Convert timestamp to Brussels timezone
        ts_raw = evt.get('timestamp', '')
        try:
            ts_utc = datetime.fromisoformat(ts_raw.replace('Z', '+00:00'))
            ts_display = ts_utc.astimezone(BRUSSELS_TZ).strftime("%H:%M")
        except Exception:
            ts_display = ts_raw[:5]
        rows += f"""
        <tr style="border-bottom:1px solid #27272a;">
            <td style="padding:8px 12px;font-size:12px;color:#a1a1aa;">{ts_display}</td>
            <td style="padding:8px 12px;font-size:12px;color:#e4e4e7;">{cat_info.get('name', evt.get('category',''))}</td>
            <td style="padding:8px 12px;font-size:12px;color:#a1a1aa;">{evt.get('details','')[:80]}</td>
        </tr>"""

    header = _build_dynamic_header(brand_name, brand_logo_url, f"{now} &middot; {len(events)} notifications &middot; Daily Summary")

    return f"""
    <div style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;max-width:700px;margin:0 auto;background:#18181b;color:#e4e4e7;border-radius:12px;overflow:hidden;">
        {header}
        <div style="padding:24px;">
            <table style="width:100%;border-collapse:collapse;">
                <thead><tr style="border-bottom:2px solid #27272a;">
                    <th style="padding:8px 12px;text-align:left;font-size:11px;color:#71717a;text-transform:uppercase;">Time</th>
                    <th style="padding:8px 12px;text-align:left;font-size:11px;color:#71717a;text-transform:uppercase;">Category</th>
                    <th style="padding:8px 12px;text-align:left;font-size:11px;color:#71717a;text-transform:uppercase;">Details</th>
                </tr></thead>
                <tbody>{rows if rows else '<tr><td colspan="3" style="padding:16px;text-align:center;color:#52525b;">No activity today</td></tr>'}</tbody>
            </table>
        </div>
        <div style="padding:12px 24px;background:#09090b;text-align:center;font-size:11px;color:#52525b;">Clara Global Protect</div>
    </div>"""


def _approval_color(status: str) -> tuple:
    """Return gradient + label for approval status."""
    if status == "approved":
        return ("linear-gradient(135deg,#22c55e,#16a34a)", "Approved")
    elif status == "rejected":
        return ("linear-gradient(135deg,#ef4444,#dc2626)", "Rejected")
    return ("linear-gradient(135deg,#f59e0b,#d97706)", "Pending Approval")


def build_approval_result_html(content_title: str, status: str, notes: str = "", approver_name: str = "", brand_name: str = "Clara", brand_logo_url: str = None) -> str:
    """Email to the content creator when their article is approved or rejected."""
    gradient, label = _approval_color(status)
    now = datetime.now(BRUSSELS_TZ).strftime("%d-%m-%Y %H:%M")
    notes_block = f'<div style="background:#27272a;border-radius:8px;padding:12px 16px;margin-top:12px;"><p style="margin:0 0 4px;font-size:11px;color:#71717a;text-transform:uppercase;">Reason</p><p style="margin:0;font-size:13px;color:#e4e4e7;">{notes}</p></div>' if notes else ""
    header = _build_dynamic_header(brand_name, brand_logo_url, f"Content {label} &middot; Clara Global Protect", gradient)

    return f"""
    <div style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;max-width:600px;margin:0 auto;background:#18181b;color:#e4e4e7;border-radius:12px;overflow:hidden;">
        {header}
        <div style="padding:24px;">
            <div style="background:#27272a;border-radius:8px;padding:16px;margin-bottom:12px;">
                <p style="margin:0 0 4px;font-size:11px;color:#71717a;text-transform:uppercase;">Article</p>
                <p style="margin:0;font-size:15px;font-weight:600;color:white;">{content_title}</p>
            </div>
            <p style="margin:0;font-size:13px;color:#a1a1aa;">
                Your article has been <strong style="color:white;">{status}</strong>{f' by {approver_name}' if approver_name else ''}.
            </p>
            {notes_block}
            <p style="margin:16px 0 0;font-size:12px;color:#52525b;">{now}</p>
        </div>
        <div style="padding:12px 24px;background:#09090b;text-align:center;font-size:11px;color:#52525b;">Clara Global Protect</div>
    </div>"""


def build_approval_request_html(content_title: str, requester_name: str, site_name: str = "", brand_name: str = "Clara", brand_logo_url: str = None) -> str:
    """Email to approvers when a content item is submitted for approval."""
    now = datetime.now(BRUSSELS_TZ).strftime("%d-%m-%Y %H:%M")
    header = _build_dynamic_header(brand_name, brand_logo_url, "Approval Requested &middot; Clara Global Protect", "linear-gradient(135deg,#f59e0b,#d97706)")

    return f"""
    <div style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;max-width:600px;margin:0 auto;background:#18181b;color:#e4e4e7;border-radius:12px;overflow:hidden;">
        {header}
        <div style="padding:24px;">
            <div style="background:#27272a;border-radius:8px;padding:16px;margin-bottom:12px;">
                <p style="margin:0 0 4px;font-size:11px;color:#71717a;text-transform:uppercase;">Article</p>
                <p style="margin:0;font-size:15px;font-weight:600;color:white;">{content_title}</p>
            </div>
            <p style="margin:0;font-size:13px;color:#a1a1aa;">
                <strong style="color:white;">{requester_name}</strong> has submitted an article for your approval{f' on <strong style="color:white;">{site_name}</strong>' if site_name else ''}.
            </p>
            <p style="margin:16px 0 0;font-size:12px;color:#52525b;">{now}</p>
        </div>
        <div style="padding:12px 24px;background:#09090b;text-align:center;font-size:11px;color:#52525b;">Clara Global Protect</div>
    </div>"""


def build_ticket_notification_html(ticket_title: str, ticket_id: str, event: str, details: str, site_name: str = "", brand_name: str = "Clara", brand_logo_url: str = None) -> str:
    """Build HTML for ticket-related email notifications."""
    now = datetime.now(BRUSSELS_TZ).strftime("%d-%m-%Y %H:%M")
    color_map = {
        "created": ("linear-gradient(135deg,#3b82f6,#2563eb)", "New Ticket"),
        "updated": ("linear-gradient(135deg,#f59e0b,#d97706)", "Ticket Updated"),
        "closed": ("linear-gradient(135deg,#22c55e,#16a34a)", "Ticket Closed"),
        "message": ("linear-gradient(135deg,#8b5cf6,#7c3aed)", "New Reply"),
    }
    gradient, label = color_map.get(event, ("linear-gradient(135deg,#f97316,#ea580c)", event.title()))
    header = _build_dynamic_header(brand_name, brand_logo_url, f"{label} &middot; Clara Global Protect", gradient)

    return f"""
    <div style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;max-width:600px;margin:0 auto;background:#18181b;color:#e4e4e7;border-radius:12px;overflow:hidden;">
        {header}
        <div style="padding:24px;">
            <div style="background:#27272a;border-radius:8px;padding:16px;margin-bottom:12px;">
                <p style="margin:0 0 4px;font-size:11px;color:#71717a;text-transform:uppercase;">Ticket</p>
                <p style="margin:0;font-size:15px;font-weight:600;color:white;">{ticket_title}</p>
            </div>
            <div style="background:#27272a;border-radius:8px;padding:16px;margin-bottom:12px;">
                <p style="margin:0;font-size:13px;color:#a1a1aa;">{details}</p>
            </div>
            <table style="width:100%;font-size:12px;color:#71717a;">
                <tr>
                    <td>Site: <strong style="color:#a1a1aa;">{site_name or 'Global'}</strong></td>
                    <td style="text-align:right;">{now}</td>
                </tr>
                <tr><td colspan="2" style="padding-top:4px;">ID: <span style="color:#52525b;">{ticket_id[:8]}...</span></td></tr>
            </table>
        </div>
        <div style="padding:12px 24px;background:#09090b;text-align:center;font-size:11px;color:#52525b;">Clara Global Protect</div>
    </div>"""


def build_temp_password_html(temp_password: str, user_name: str = "", brand_name: str = "Clara", brand_logo_url: str = None) -> str:
    """Build HTML email for temporary password (forgot password flow)."""
    now = datetime.now(BRUSSELS_TZ).strftime("%d-%m-%Y %H:%M")
    header = _build_dynamic_header(brand_name, brand_logo_url, "Password Reset &middot; Clara Global Protect", "linear-gradient(135deg,#ef4444,#dc2626)")

    return f"""
    <div style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;max-width:600px;margin:0 auto;background:#18181b;color:#e4e4e7;border-radius:12px;overflow:hidden;">
        {header}
        <div style="padding:24px;">
            <p style="margin:0 0 16px;font-size:14px;color:#a1a1aa;">
                {f'Hello {user_name},' if user_name else 'Hello,'}
            </p>
            <p style="margin:0 0 16px;font-size:13px;color:#a1a1aa;">
                A password reset was requested for your account. Use the temporary password below to log in. You will be required to set a new password immediately.
            </p>
            <div style="background:#27272a;border:2px dashed #f97316;border-radius:8px;padding:20px;text-align:center;margin-bottom:16px;">
                <p style="margin:0 0 4px;font-size:11px;color:#71717a;text-transform:uppercase;">Temporary Password</p>
                <p style="margin:0;font-size:22px;font-weight:700;color:#f97316;letter-spacing:2px;font-family:monospace;">{temp_password}</p>
            </div>
            <p style="margin:0 0 4px;font-size:12px;color:#ef4444;">
                This temporary password is valid for a single login. Change your password immediately after logging in.
            </p>
            <p style="margin:16px 0 0;font-size:12px;color:#52525b;">{now}</p>
        </div>
        <div style="padding:12px 24px;background:#09090b;text-align:center;font-size:11px;color:#52525b;">Clara Global Protect</div>
    </div>"""


def build_password_changed_confirmation_html(user_name: str = "", brand_name: str = "Clara", brand_logo_url: str = None) -> str:
    """Build HTML email confirming password was changed successfully."""
    now = datetime.now(BRUSSELS_TZ).strftime("%d-%m-%Y %H:%M")
    header = _build_dynamic_header(brand_name, brand_logo_url, "Password Changed &middot; Clara Global Protect", "linear-gradient(135deg,#22c55e,#16a34a)")

    return f"""
    <div style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;max-width:600px;margin:0 auto;background:#18181b;color:#e4e4e7;border-radius:12px;overflow:hidden;">
        {header}
        <div style="padding:24px;">
            <p style="margin:0 0 16px;font-size:14px;color:#a1a1aa;">
                {f'Hello {user_name},' if user_name else 'Hello,'}
            </p>
            <p style="margin:0 0 16px;font-size:13px;color:#a1a1aa;">
                Your password has been successfully changed. If you did not make this change, please contact your administrator immediately.
            </p>
            <p style="margin:16px 0 0;font-size:12px;color:#52525b;">{now}</p>
        </div>
        <div style="padding:12px 24px;background:#09090b;text-align:center;font-size:11px;color:#52525b;">Clara Global Protect</div>
    </div>"""


async def send_ticket_notification(to_email: str, ticket_title: str, ticket_id: str, event: str, details: str, site_name: str = ""):
    """Send a ticket notification email + admin copy."""
    from database import db
    smtp_config = await get_mail_config()
    if not smtp_config or not mail_ready(smtp_config):
        logger.debug("Ticket notification: SMTP not configured")
        return False

    subject_map = {
        "created": f"New Ticket: {ticket_title}",
        "updated": f"Ticket Updated: {ticket_title}",
        "closed": f"Ticket Closed: {ticket_title}",
        "message": f"New Reply on Ticket: {ticket_title}",
    }
    branding = await _get_branding_info()
    subject = f"Clara Global Protect - {subject_map.get(event, ticket_title)}"
    html = build_ticket_notification_html(ticket_title, ticket_id, event, details, site_name, brand_name=branding["brand_name"], brand_logo_url=branding["brand_logo_url"])
    result = False
    if await personal_allowed(to_email, "tickets"):
        result = await send_email_with_config(smtp_config, to_email, subject, html)
    # Always send admin copy
    if to_email != SYSTEM_ADMIN_EMAIL:
        await _send_admin_copy(subject, html, exclude_email=to_email)
    return result


async def send_temp_password_email(to_email: str, temp_password: str, user_name: str = ""):
    """Send temporary password email for forgot-password flow + admin alert."""
    from database import db
    smtp_config = await get_mail_config()
    if not smtp_config or not mail_ready(smtp_config):
        logger.debug("Temp password email: SMTP not configured")
        return False

    branding = await _get_branding_info()
    html = build_temp_password_html(temp_password, user_name, brand_name=branding["brand_name"], brand_logo_url=branding["brand_logo_url"])
    subject = "Clara Global Protect - Password Reset"
    result = await send_email_with_config(smtp_config, to_email, subject, html)
    admin_html = build_notification_html(
        "Password Reset Requested", "security",
        f"A temporary password was sent to {to_email} ({user_name or 'unknown'}).",
        user_name=user_name, brand_name=branding["brand_name"], brand_logo_url=branding["brand_logo_url"]
    )
    await _send_admin_copy(f"Clara Global Protect: Password Reset - {to_email}", admin_html)
    return result


async def send_password_changed_email(to_email: str, user_name: str = ""):
    """Send confirmation email after password was changed + admin alert."""
    from database import db
    smtp_config = await get_mail_config()
    if not smtp_config or not mail_ready(smtp_config):
        logger.debug("Password changed email: SMTP not configured")
        return False

    branding = await _get_branding_info()
    html = build_password_changed_confirmation_html(user_name, brand_name=branding["brand_name"], brand_logo_url=branding["brand_logo_url"])
    subject = "Clara Global Protect - Password Changed Successfully"
    result = await send_email_with_config(smtp_config, to_email, subject, html)
    admin_html = build_notification_html(
        "Password Changed", "security",
        f"Password was changed for {to_email} ({user_name or 'unknown'}).",
        user_name=user_name, brand_name=branding["brand_name"], brand_logo_url=branding["brand_logo_url"]
    )
    await _send_admin_copy(f"Clara Global Protect: Password Changed - {to_email}", admin_html)
    return result


async def send_content_approval_notification(
    to_email: str,
    to_name: str,
    content_title: str,
    approval_status: str,
    approval_notes: str = "",
    approver_name: str = "",
    content_url: str = None,
):
    """Send approval result email (approved/rejected) to the content creator + admin copy."""
    from database import db
    smtp_config = await get_mail_config()
    if not smtp_config or not mail_ready(smtp_config):
        logger.debug("Approval notification: SMTP not configured")
        return

    branding = await _get_branding_info()
    html = build_approval_result_html(content_title, approval_status, approval_notes, approver_name, brand_name=branding["brand_name"], brand_logo_url=branding["brand_logo_url"])
    subject = f"Content {'Approved' if approval_status == 'approved' else 'Rejected'}: {content_title}"
    if await personal_allowed(to_email, "approvals"):
        await send_email_with_config(smtp_config, to_email, subject, html)
    await _send_admin_copy(f"Clara Global Protect: {subject}", html, exclude_email=to_email)
    logger.info(f"Approval notification sent to {to_email} ({approval_status})")


async def send_approval_request_notification(
    content_title: str,
    requester_name: str,
    main_site_id: str = "",
    site_name: str = "",
):
    """Send approval request email to all users with approval permission + admin copy."""
    from database import db
    smtp_config = await get_mail_config()
    if not smtp_config or not mail_ready(smtp_config):
        logger.debug("Approval request notification: SMTP not configured")
        return

    branding = await _get_branding_info()

    # Find users with approval rights for this site
    approver_roles = ['admin', 'news_admin']
    approvers = []

    if main_site_id:
        accesses = await db.main_site_users.find(
            {"main_site_id": main_site_id, "role": {"$in": approver_roles}},
            {"_id": 0, "user_id": 1}
        ).to_list(100)
        user_ids = list(set(a["user_id"] for a in accesses))
        if user_ids:
            approvers = await db.users.find(
                {"id": {"$in": user_ids}},
                {"_id": 0, "email": 1, "name": 1}
            ).to_list(100)

    # Also include network admins
    network_admins = await db.users.find(
        {"is_network_admin": True},
        {"_id": 0, "email": 1, "name": 1}
    ).to_list(50)
    seen = {a["email"] for a in approvers}
    for na in network_admins:
        if na["email"] not in seen:
            approvers.append(na)
            seen.add(na["email"])

    if not approvers:
        logger.debug("No approvers found for approval request notification")
        # Still send admin copy even if no approvers found
        html = build_approval_request_html(content_title, requester_name, site_name, brand_name=branding["brand_name"], brand_logo_url=branding["brand_logo_url"])
        await _send_admin_copy(f"Clara Global Protect: Approval Requested: {content_title}", html)
        return

    html = build_approval_request_html(content_title, requester_name, site_name, brand_name=branding["brand_name"], brand_logo_url=branding["brand_logo_url"])
    subject = f"Approval Requested: {content_title}"
    sent = 0
    sent_emails = set()
    for approver in approvers:
        if not await personal_allowed(approver["email"], "approvals"):
            continue
        success = await send_email_with_config(smtp_config, approver["email"], subject, html)
        if success:
            sent += 1
            sent_emails.add(approver["email"])
    # Admin copy if not already sent to admin
    if SYSTEM_ADMIN_EMAIL not in sent_emails:
        await _send_admin_copy(f"Clara Global Protect: {subject}", html)
    logger.info(f"Approval request sent to {sent} approvers")


def build_invite_email_html(user_name: str, site_name: str, role: str, temp_password: str, inviter_name: str = "", brand_name: str = "Clara", brand_logo_url: str = None) -> str:
    """Build HTML email for user invitation with temporary password. No Clara Global Protect footer."""
    now = datetime.now(BRUSSELS_TZ).strftime("%d-%m-%Y %H:%M")
    header = _build_dynamic_header(brand_name, brand_logo_url, "You've been invited!")

    return f"""
    <div style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;max-width:600px;margin:0 auto;background:#18181b;color:#e4e4e7;border-radius:12px;overflow:hidden;">
        {header}
        <div style="padding:24px;">
            <p style="margin:0 0 16px;font-size:14px;color:#e4e4e7;">
                Hello {user_name},
            </p>
            <p style="margin:0 0 16px;font-size:13px;color:#a1a1aa;">
                {f'<strong style="color:white;">{inviter_name}</strong> has invited you' if inviter_name else 'You have been invited'} to join <strong style="color:white;">{site_name}</strong> as <strong style="color:#f97316;">{role}</strong>.
            </p>
            <div style="background:#27272a;border-radius:8px;padding:16px;margin-bottom:16px;">
                <p style="margin:0 0 4px;font-size:11px;color:#71717a;text-transform:uppercase;">Site</p>
                <p style="margin:0;font-size:15px;font-weight:600;color:white;">{site_name}</p>
            </div>
            <div style="background:#27272a;border:2px dashed #f97316;border-radius:8px;padding:20px;text-align:center;margin-bottom:16px;">
                <p style="margin:0 0 4px;font-size:11px;color:#71717a;text-transform:uppercase;">Your Temporary Password</p>
                <p style="margin:0;font-size:22px;font-weight:700;color:#f97316;letter-spacing:2px;font-family:monospace;">{temp_password}</p>
            </div>
            <p style="margin:0 0 16px;font-size:13px;color:#a1a1aa;">
                Log in at <a href="https://clara.koodh.com" style="color:#f97316;text-decoration:none;font-weight:600;">clara.koodh.com</a> using your email and this temporary password. You will be asked to set a new password immediately.
            </p>
            <p style="margin:0;font-size:12px;color:#ef4444;">
                This temporary password is for a single use only. Please change it upon your first login.
            </p>
            <p style="margin:16px 0 0;font-size:12px;color:#52525b;">{now}</p>
        </div>
    </div>"""


async def send_invite_email(to_email: str, user_name: str, site_name: str, role: str, temp_password: str, inviter_name: str = ""):
    """Send invitation email with temporary password."""
    from database import db
    smtp_config = await get_mail_config()
    if not smtp_config or not mail_ready(smtp_config):
        logger.debug("Invite email: SMTP not configured")
        return False

    branding = await _get_branding_info()
    html = build_invite_email_html(user_name, site_name, role, temp_password, inviter_name, brand_name=branding["brand_name"], brand_logo_url=branding["brand_logo_url"])
    subject = f"{branding['brand_name']} - You've been invited to {site_name}"
    result = await send_email_with_config(smtp_config, to_email, subject, html)
    await _send_admin_copy(f"{branding['brand_name']}: User Invited - {to_email} to {site_name}", html, exclude_email=to_email)
    return result


def build_task_status_html(task_title: str, board_name: str, old_status: str, new_status: str, mover_name: str, site_name: str = "", brand_name: str = "Clara", brand_logo_url: str = None) -> str:
    """Build HTML email for task status change notification."""
    now = datetime.now(BRUSSELS_TZ).strftime("%d-%m-%Y %H:%M")
    status_colors = {
        "To Do": "#71717a", "In Progress": "#3b82f6", "Review": "#f59e0b", "Done": "#22c55e"
    }
    color = status_colors.get(new_status, "#8b5cf6")
    header = _build_dynamic_header(brand_name, brand_logo_url, "Task Status Update &middot; Clara Global Protect", f"linear-gradient(135deg,{color},{color}dd)")

    return f"""
    <div style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;max-width:600px;margin:0 auto;background:#18181b;color:#e4e4e7;border-radius:12px;overflow:hidden;">
        {header}
        <div style="padding:24px;">
            <div style="background:#27272a;border-radius:8px;padding:16px;margin-bottom:16px;">
                <p style="margin:0 0 4px;font-size:11px;color:#71717a;text-transform:uppercase;">Task</p>
                <p style="margin:0;font-size:15px;font-weight:600;color:white;">{task_title}</p>
            </div>
            <div style="display:flex;align-items:center;gap:8px;margin-bottom:16px;">
                <span style="background:#27272a;border-radius:6px;padding:6px 12px;font-size:13px;color:#a1a1aa;">{old_status}</span>
                <span style="color:#71717a;font-size:14px;">&#8594;</span>
                <span style="background:{color}22;border:1px solid {color}44;border-radius:6px;padding:6px 12px;font-size:13px;color:{color};font-weight:600;">{new_status}</span>
            </div>
            <table style="width:100%;font-size:12px;color:#71717a;">
                <tr><td>Board: <strong style="color:#a1a1aa;">{board_name}</strong></td></tr>
                <tr><td>Moved by: <strong style="color:#a1a1aa;">{mover_name}</strong></td></tr>
                {f'<tr><td>Site: <strong style="color:#a1a1aa;">{site_name}</strong></td></tr>' if site_name else ''}
                <tr><td style="padding-top:8px;">{now}</td></tr>
            </table>
        </div>
        <div style="padding:12px 24px;background:#09090b;text-align:center;font-size:11px;color:#52525b;">Clara Global Protect</div>
    </div>"""


async def send_task_status_notification(task_title: str, board_name: str, old_status: str, new_status: str, mover_name: str, notify_emails: list, site_name: str = ""):
    """Send task status change email to all involved parties."""
    from database import db
    smtp_config = await get_mail_config()
    if not smtp_config or not mail_ready(smtp_config):
        logger.debug("Task status notification: SMTP not configured")
        return

    branding = await _get_branding_info()
    html = build_task_status_html(task_title, board_name, old_status, new_status, mover_name, site_name, brand_name=branding["brand_name"], brand_logo_url=branding["brand_logo_url"])
    subject = f"Clara Tasks - {task_title}: {old_status} → {new_status}"
    for email in notify_emails:
        if await personal_allowed(email, "tasks"):
            await send_email_with_config(smtp_config, email, subject, html)
    await _send_admin_copy(subject, html)


# ── BROADCAST / LAYOUT-DRIVEN NOTIFICATIONS ───────────────────

DEFAULT_LAYOUT = {
    "show_main_site_logo": True,
    "show_clara_logo": True,
    "banner_gradient_from": "#7c1ac8",
    "banner_gradient_to": "#dd0c51",
    "footer_text": "You received this because you're a member of this site. Manage your preferences in your dashboard.",
}

SEVERITY_STYLES = {
    "info":        {"label": "Info",        "color": "#0ea5e9", "icon": "&#9432;"},
    "success":     {"label": "Success",     "color": "#10b981", "icon": "&#10003;"},
    "warning":     {"label": "Warning",     "color": "#f59e0b", "icon": "&#9888;"},
    "maintenance": {"label": "Maintenance", "color": "#dc2626", "icon": "&#128295;"},
}


async def get_site_notification_layout(main_site_id: str = "") -> dict:
    """Get layout config for a site (banner, logos, footer). Falls back to defaults."""
    from database import db
    layout = None
    if main_site_id:
        layout = await db.notification_config.find_one(
            {"type": "layout", "main_site_id": main_site_id}, {"_id": 0}
        )
    if not layout:
        layout = await db.notification_config.find_one(
            {"type": "layout", "main_site_id": "global"}, {"_id": 0}
        )
    merged = {**DEFAULT_LAYOUT}
    if layout:
        for k in DEFAULT_LAYOUT:
            if layout.get(k) is not None:
                merged[k] = layout[k]
    return merged


async def _get_site_logo(main_site_id: str = "") -> str:
    """Resolve the main site's logo URL (best effort)."""
    if not main_site_id:
        return ""
    from database import db
    site = await db.main_sites.find_one({"id": main_site_id}, {"_id": 0, "logo_url": 1, "name": 1})
    if not site:
        return ""
    return site.get("logo_url") or ""


def build_broadcast_html(
    title: str,
    body_html: str,
    severity: str = "info",
    site_name: str = "",
    sender_name: str = "",
    layout: dict = None,
    site_logo_url: str = "",
    clara_logo_url: str = "",
) -> str:
    """Build HTML email body for a broadcast / announcement / maintenance message."""
    cfg = {**DEFAULT_LAYOUT, **(layout or {})}
    sev = SEVERITY_STYLES.get(severity, SEVERITY_STYLES["info"])
    now = datetime.now(BRUSSELS_TZ).strftime("%d-%m-%Y %H:%M")

    gradient = f"linear-gradient(135deg, {cfg['banner_gradient_from']}, {cfg['banner_gradient_to']})"
    logos = []
    if cfg.get("show_main_site_logo") and site_logo_url:
        logos.append(f'<img src="{site_logo_url}" alt="{site_name}" style="max-height:34px;max-width:160px;display:block;" />')
    if cfg.get("show_clara_logo") and clara_logo_url:
        logos.append(f'<img src="{clara_logo_url}" alt="Koodh Clara" style="max-height:30px;max-width:140px;display:block;opacity:.92;" />')
    if not logos:
        logos.append(f'<h1 style="margin:0;font-size:18px;color:#fff;">{site_name or "Notification"}</h1>')
    logo_row = '<div style="display:flex;align-items:center;gap:18px;">' + "".join(logos) + '</div>'

    severity_pill = (
        f'<span style="display:inline-block;background:{sev["color"]};color:#fff;'
        f'padding:4px 10px;border-radius:999px;font-size:11px;font-weight:700;letter-spacing:.06em;'
        f'text-transform:uppercase;">{sev["icon"]} {sev["label"]}</span>'
    )

    sender_line = f'<p style="margin:0;font-size:12px;color:#71717a;">From <strong>{sender_name}</strong></p>' if sender_name else ""

    return f"""
    <div style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;max-width:640px;margin:0 auto;background:#ffffff;border-radius:14px;overflow:hidden;border:1px solid #e4e4e7;">
        <div style="background:{gradient};padding:22px 28px;">
            {logo_row}
        </div>
        <div style="padding:28px 32px;">
            <div style="margin-bottom:14px;">{severity_pill}</div>
            <h2 style="margin:0 0 14px;font-size:22px;color:#18181b;line-height:1.3;">{title}</h2>
            <div style="font-size:15px;line-height:1.65;color:#3f3f46;">
                {body_html}
            </div>
            <div style="margin-top:28px;padding-top:18px;border-top:1px solid #f4f4f5;display:flex;justify-content:space-between;align-items:center;">
                <div>{sender_line}</div>
                <div style="font-size:11px;color:#a1a1aa;">{now}</div>
            </div>
        </div>
        <div style="padding:14px 28px;background:#fafafa;text-align:center;font-size:11px;color:#71717a;">
            {cfg.get("footer_text", "")}
        </div>
    </div>"""

