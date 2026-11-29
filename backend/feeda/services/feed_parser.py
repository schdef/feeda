import html
import re
from typing import Optional
import feedparser
import httpx
from bs4 import BeautifulSoup
from dateutil import parser
from urllib.parse import urlparse, urljoin

def decode_html_text(text: Optional[str]) -> str:
    if not text:
        return ""
    # Unescape twice to handle double-escaped entities like &amp;#8217;
    return html.unescape(html.unescape(str(text))).strip()


def discover_feed_url(html_text: str, base_url: str) -> Optional[str]:
    """Find an RSS, Atom, or JSON Feed alternate link in HTML and resolve it against base_url."""
    if not html_text:
        return None
    try:
        soup = BeautifulSoup(html_text, "html.parser")
        allowed_types = {
            "application/rss+xml",
            "application/atom+xml",
            "application/feed+json",
        }
        for link in soup.find_all("link"):
            rel = link.get("rel")
            if isinstance(rel, list):
                rels = [r.strip().lower() for r in rel if isinstance(r, str)]
            elif isinstance(rel, str):
                rels = [r.strip().lower() for r in rel.split()]
            else:
                rels = []
            if "alternate" not in rels:
                continue
            link_type = (link.get("type") or "").split(";")[0].strip().lower()
            if link_type not in allowed_types:
                continue
            href = (link.get("href") or "").strip()
            if href:
                return urljoin(base_url, href)
    except Exception:
        return None
    return None


_DANGEROUS_TAGS = ("script", "iframe", "object", "embed", "style")
_URI_ATTRS = ("href", "src", "xlink:href", "action", "formaction", "data", "poster")


def sanitize_feed_html(raw_html: Optional[str]) -> Optional[str]:
    """Strip unsafe tags, inline event handlers, and dangerous URI schemes from feed HTML."""
    if raw_html is None:
        return None
    if not raw_html:
        return ""
    try:
        soup = BeautifulSoup(raw_html, "html.parser")
        for tag in soup.find_all(_DANGEROUS_TAGS):
            tag.decompose()
        for tag in soup.find_all(True):
            for attr in list(tag.attrs.keys()):
                attr_lower = attr.lower()
                if attr_lower.startswith("on"):
                    del tag.attrs[attr]
                    continue
                if attr_lower in _URI_ATTRS:
                    val = tag.attrs.get(attr)
                    if isinstance(val, list):
                        val_str = " ".join(str(v) for v in val)
                    else:
                        val_str = str(val or "")
                    normalized = re.sub(r"[\s\x00-\x1f]+", "", val_str).lower()
                    if normalized.startswith(("javascript:", "vbscript:", "data:text/html")):
                        del tag.attrs[attr]
        return str(soup)
    except Exception:
        return raw_html


async def parse_feed_metadata(url: str) -> dict:
    async with httpx.AsyncClient(timeout=10.0, follow_redirects=True) as client:
        try:
            resp = await client.get(url)
            d = feedparser.parse(resp.content)
            has_feed = bool(d.entries or (getattr(d, "version", "") and d.feed.get("title")))
            title = decode_html_text(d.feed.get('title', url)) if has_feed else url
            site_url = d.feed.get('link', '') if has_feed else ''
            desc = decode_html_text(d.feed.get('description', '')) if has_feed else ''
            
            # Favicon resolution with high-res Google favicon fallback
            favicon = None
            if site_url:
                parsed = urlparse(site_url)
                favicon = f"https://www.google.com/s2/favicons?domain={parsed.netloc}&sz=64"
                
            return {
                "title": title,
                "site_url": site_url,
                "description": desc,
                "favicon_url": favicon,
                "has_feed": has_feed,
            }
        except Exception:
            return {}

def extract_audio(entry) -> tuple[Optional[str], Optional[str]]:
    """Extract audio/* enclosure URL and duration from entry."""
    audio_url: Optional[str] = None
    audio_duration: Optional[str] = None
    if hasattr(entry, 'enclosures') and entry.enclosures:
        for enc in entry.enclosures:
            if isinstance(enc, dict):
                enc_type = (enc.get('type') or '').lower()
                href = enc.get('href') or enc.get('url')
                if enc_type.startswith('audio/') and href:
                    audio_url = href
                    if enc.get('duration'):
                        audio_duration = str(enc.get('duration')).strip()
                    break
    if not audio_url and hasattr(entry, 'links') and entry.links:
        for lnk in entry.links:
            if isinstance(lnk, dict) and lnk.get('rel') == 'enclosure':
                lnk_type = (lnk.get('type') or '').lower()
                href = lnk.get('href')
                if lnk_type.startswith('audio/') and href:
                    audio_url = href
                    if lnk.get('duration'):
                        audio_duration = str(lnk.get('duration')).strip()
                    break
    if not audio_duration:
        itunes_dur = entry.get('itunes_duration') if hasattr(entry, 'get') else getattr(entry, 'itunes_duration', None)
        if itunes_dur:
            audio_duration = str(itunes_dur).strip()
    return audio_url, audio_duration


def extract_image(entry, content_html: str = "") -> str | None:
    """Extract lead image from entry media tags or inline HTML."""
    # 1. Media content
    if hasattr(entry, 'media_content') and entry.media_content:
        for m in entry.media_content:
            if isinstance(m, dict) and m.get('url'):
                return m['url']
    # 2. Media thumbnail
    if hasattr(entry, 'media_thumbnail') and entry.media_thumbnail:
        for m in entry.media_thumbnail:
            if isinstance(m, dict) and m.get('url'):
                return m['url']
    # 3. Enclosures
    if hasattr(entry, 'enclosures') and entry.enclosures:
        for enc in entry.enclosures:
            if isinstance(enc, dict) and enc.get('type', '').startswith('image/') and enc.get('href'):
                return enc['href']
    # 4. First <img> tag in HTML content or summary
    if content_html:
        try:
            soup = BeautifulSoup(content_html, 'html.parser')
            img = soup.find('img')
            if img and img.get('src'):
                src = img['src']
                # Ignore tracking pixels and 1x1 gifs
                if not any(x in src.lower() for x in ['1x1', 'pixel', 'tracker', 'stat.gif', 'beacon']):
                    return src
        except Exception:
            pass
    return None

def clean_text_snippet(raw_html: str, max_len: int = 260) -> str:
    """Extract clean plain text snippet from HTML."""
    if not raw_html:
        return ""
    try:
        soup = BeautifulSoup(raw_html, 'html.parser')
        # Remove script, style, img
        for tag in soup(['script', 'style', 'img', 'video', 'audio', 'figure']):
            tag.decompose()
        text = soup.get_text(separator=' ')
        # Collapse whitespace
        text = ' '.join(text.split()).strip()
        text = decode_html_text(text)
        if len(text) > max_len:
            return text[:max_len].rsplit(' ', 1)[0] + '...'
        return text
    except Exception:
        return decode_html_text(raw_html[:max_len])

def parse_entries(content: bytes) -> list:
    d = feedparser.parse(content)
    entries = []
    for entry in d.entries:
        try:
            published = None
            if hasattr(entry, 'published'):
                published = parser.parse(entry.published).isoformat()
            elif hasattr(entry, 'updated'):
                published = parser.parse(entry.updated).isoformat()
        except:
            published = None
            
        content_text = None
        if hasattr(entry, 'content'):
            content_text = entry.content[0].value
        elif hasattr(entry, 'summary'):
            content_text = entry.summary
            
        raw_summary = entry.get('summary', '') or content_text or ''
        image_url = extract_image(entry, content_text or raw_summary)
        summary_clean = clean_text_snippet(raw_summary)
        audio_url, audio_duration = extract_audio(entry)
        sanitized_content = sanitize_feed_html(decode_html_text(content_text)) if content_text else None

        entries.append({
            "guid": entry.get('id', entry.get('link', '')),
            "url": entry.get('link', ''),
            "title": decode_html_text(entry.get('title', 'Untitled')),
            "author": decode_html_text(entry.get('author', '')),
            "summary": summary_clean,
            "content": sanitized_content,
            "image_url": image_url,
            "audio_url": audio_url,
            "audio_duration": audio_duration,
            "published_at": published
        })
    return entries
