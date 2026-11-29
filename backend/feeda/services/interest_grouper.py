import asyncio
import re
import logging
from typing import List, Dict, Any, Optional, Set

from feeda.services.ai_summary import (
    extract_entities,
    parse_story_signature,
    generate_story_signature,
    clean_html_text,
)
from feeda.services.feed_parser import decode_html_text
from feeda.routers.articles import compute_likelihood_tier, get_likelihood_thresholds

logger = logging.getLogger(__name__)

# Predefined Topic Taxonomy for Interest Board
TOPIC_TAXONOMY: List[Dict[str, Any]] = [
    {
        "name": "AI & Machine Learning",
        "emoji": "🤖",
        "slug": "ai-machine-learning",
        "entities": {
            "openai", "chatgpt", "gpt-4", "gpt-4o", "gpt-5", "sora", "dall-e", "o1", "o3",
            "anthropic", "claude", "nvidia", "cuda", "geforce", "rtx", "blackwell", "hopper",
            "deepseek", "mistral", "perplexity", "hugging face", "stability ai", "midjourney",
            "gemini", "deepmind", "copilot", "llama", "sam altman", "jensen huang",
            "künstliche intelligenz"
        },
        "action_clusters": set(),
        "keywords": {
            "ai", "artificial intelligence", "machine learning", "deep learning", "neural network",
            "neural networks", "llm", "llms", "nlp", "transformer", "transformers", "diffusion",
            "genai", "generative ai", "prompt", "prompts", "prompting", "agentic", "agent",
            "agents", "agi", "superintelligence", "super intelligence", "multimodal", "multi-modal",
            "fine-tuning", "chatbot", "chatbots", "rag", "embeddings", "synthetic data",
            "context window", "tokenizer", "tokens", "inference", "ai boom", "ai models",
            "ai agent", "ai agents", "foundation model", "foundation models",
            # German keywords
            "ki", "künstliche intelligenz", "kuenstliche intelligenz", "ki-modell", "ki-modelle",
            "ki-agent", "ki-agenten", "generative ki", "sprachmodell", "sprachmodelle",
            "maschinelles lernen", "neuronales netz", "neuronale netze", "trainingsdaten", "rechenzentrum"
        }
    },
    {
        "name": "Electric Vehicles & Mobility",
        "emoji": "🚗",
        "slug": "electric-vehicles-mobility",
        "entities": {
            "tesla", "cybertruck", "model 3", "model y", "model s", "model x", "roadster",
            "supercharger", "rivian", "r1t", "r1s", "lucid", "byd", "ford", "gm", "general motors",
            "chevrolet", "volkswagen", "vw", "bmw", "mercedes", "audi", "porsche", "toyota", "honda",
            "hyundai", "kia", "waymo", "cruise", "zoox", "elon musk", "elektroauto", "deutsche bahn"
        },
        "action_clusters": {"recall_safety"},
        "keywords": {
            "ev", "evs", "electric vehicle", "electric vehicles", "electric car", "electric cars",
            "battery", "batteries", "charging", "supercharger", "autonomous vehicle",
            "autonomous driving", "self-driving", "driverless", "robotaxi", "robotaxis",
            "autopilot", "fsd", "full self-driving", "automotive", "car", "cars", "vehicle",
            "vehicles", "suv", "suvs", "sedan", "powertrain", "gigafactory", "lidar", "mobility",
            "automaker", "automakers",
            # German keywords
            "elektroauto", "elektroautos", "e-auto", "e-autos", "elektromobilität", "e-mobilität",
            "batterie", "batterien", "akku", "akkus", "ladeinfrastruktur", "ladestation", "ladesäule",
            "reichweite", "autonomes fahren", "verbrenner", "fahrzeug", "fahrzeuge", "autoindustrie",
            "verkehrswende", "mobilität"
        }
    },
    {
        "name": "Big Tech & Software",
        "emoji": "💻",
        "slug": "big-tech-software",
        "entities": {
            "apple", "iphone", "ipad", "macbook", "mac", "vision pro", "airpods", "apple watch",
            "ios", "macos", "google", "android", "pixel", "youtube", "chrome", "chromebook",
            "microsoft", "windows", "azure", "office 365", "meta", "facebook", "instagram",
            "threads", "whatsapp", "amazon", "aws", "alexa", "kindle", "prime", "github",
            "gitlab", "discord", "stripe", "paypal", "salesforce", "oracle", "tim cook",
            "satya nadella", "sundar pichai", "mark zuckerberg", "jeff bezos", "bill gates",
            "sap", "telekom", "deutsche telekom"
        },
        "action_clusters": set(),
        "keywords": {
            "software", "app", "apps", "browser", "operating system", "os", "linux", "kernel",
            "cloud", "saas", "api", "apis", "sdk", "sdks", "platform", "open source",
            "open-source", "oss", "developer", "developers", "programming", "programmer",
            "coding", "codebase", "python", "javascript", "typescript", "rust", "golang", "c++",
            "react", "vue", "database", "sqlite", "postgres", "postgresql", "redis", "docker",
            "kubernetes", "backend", "frontend", "compiler", "git", "framework",
            "web development", "firmware", "web",
            # German keywords
            "anwendung", "entwickler", "entwicklung", "programmierung", "programmiersprache",
            "quellcode", "betriebssystem", "datenbank", "schnittstelle", "plattform", "applikation"
        }
    },
    {
        "name": "Cybersecurity & Privacy",
        "emoji": "🔒",
        "slug": "cybersecurity-privacy",
        "entities": {
            "cisa", "fbi", "bsi", "datenschutz"
        },
        "action_clusters": {"security_incident"},
        "keywords": {
            "security", "cybersecurity", "cyberattack", "cyberattacks", "hack", "hacker", "hackers",
            "hacking", "hacked", "breach", "breached", "leak", "leaked", "leaks", "vulnerability",
            "vulnerabilities", "exploit", "exploits", "exploited", "zero-day", "zero-days", "flaw",
            "flaws", "malware", "ransomware", "spyware", "trojan", "phishing", "ddos", "botnet",
            "encryption", "encrypted", "privacy", "surveillance", "cve", "infosec", "passwords",
            "credential", "credentials", "backdoor", "spy", "espionage", "data breach", "patch",
            "security flaw",
            # German keywords
            "datenschutz", "dsgvo", "gdpr", "cyberangriff", "cyberangriffe", "cyber-angriff",
            "cyberkriminalität", "sicherheitslücke", "sicherheitslücken", "schwachstelle",
            "schwachstellen", "datenleck", "datenpanne", "verschlüsselung", "überwachung",
            "passwort", "passwörter", "it-sicherheit", "sicherheit", "trojaner", "erpressungstrojaner",
            "gehackt", "phishing"
        }
    },
    {
        "name": "Business & Markets",
        "emoji": "📈",
        "slug": "business-markets",
        "entities": {
            "sec", "federal reserve", "bafin", "allianz", "bayer", "basf", "lufthansa", "handelsblatt"
        },
        "action_clusters": {"business_deal", "workforce_leadership"},
        "keywords": {
            "business", "market", "markets", "stock", "stocks", "shares", "revenue", "earnings",
            "quarter", "q1", "q2", "q3", "q4", "investor", "investors", "investment",
            "investments", "invest", "invested", "valuation", "ipo", "funding", "fund",
            "fundraise", "round", "venture capital", "vc", "yc", "acquisition", "acquire",
            "acquired", "merger", "profit", "profits", "profitable", "loss", "losses", "economy",
            "economic", "inflation", "recession", "gdp", "trade", "tariffs", "tariff", "fed",
            "rate cut", "interest rates", "sales", "ceo", "cfo", "layoffs", "layoff", "job cuts",
            "startup", "startups", "wall street", "dow", "nasdaq", "s&p",
            # German keywords
            "wirtschaft", "aktie", "aktien", "börse", "umsatz", "gewinn", "verlust", "quartal",
            "quartalszahlen", "finanzierung", "finanzierungsrunde", "bewertung", "übernahme",
            "fusion", "konzern", "unternehmen", "markt", "märkte", "rezession", "leitzins",
            "zinsen", "ezb", "handel", "investition", "investoren", "stellenabbau"
        }
    },
    {
        "name": "Science & Space",
        "emoji": "🚀",
        "slug": "science-space",
        "entities": {
            "spacex", "starlink", "falcon 9", "starship", "nasa", "esa", "blue origin",
            "fraunhofer", "max planck"
        },
        "action_clusters": set(),
        "keywords": {
            "space", "orbit", "orbital", "satellite", "satellites", "rocket", "rockets", "launch",
            "moon", "mars", "astronomy", "telescope", "james webb", "hubble", "astrophysics",
            "physics", "quantum", "quantum computing", "biology", "biological", "genetics",
            "genome", "dna", "rna", "glp-1", "glp-1s", "glp1", "medical", "medicine",
            "healthcare", "disease", "disorder", "disorders", "cancer", "drug", "drugs",
            "vaccine", "clinical trial", "research", "researchers", "scientists", "laboratory",
            "fusion", "nuclear", "particle", "cosmos", "universe", "planet", "asteroid",
            "astronaut", "interspecies", "scientific",
            # German keywords
            "forschung", "forscher", "wissenschaft", "wissenschaftler", "raumfahrt", "weltraum",
            "satellit", "satelliten", "rakete", "raketen", "mond", "universum", "teleskop",
            "quantencomputer", "quantenphysik", "biologie", "genetik", "medizin", "gesundheit",
            "krebs", "studie", "labor", "kernfusion", "astronomie"
        }
    },
    {
        "name": "Media & Entertainment",
        "emoji": "🎬",
        "slug": "media-entertainment",
        "entities": {
            "tiktok", "bytedance", "netflix", "spotify", "playstation", "nintendo", "sony"
        },
        "action_clusters": set(),
        "keywords": {
            "media", "streaming", "music", "album", "song", "video", "film", "films", "movie",
            "movies", "cinema", "tv", "television", "series", "episode", "episodes", "podcast",
            "podcasts", "creator", "creators", "influencer", "influencers", "hollywood",
            "entertainment", "game", "games", "gaming", "gamer", "console", "switch", "steam",
            "trailer", "box office", "anime", "comic", "books", "puzzle", "sony", "playstation",
            "ps5", "ps6",
            # German keywords
            "serie", "serien", "kino", "musik", "fernsehen", "unterhaltung", "videospiel",
            "videospiele", "spiele", "konsole", "medien", "hörbuch", "buch", "bücher",
            "rezension", "folge", "staffel"
        }
    },
    {
        "name": "Hardware & Gadgets",
        "emoji": "📱",
        "slug": "hardware-gadgets",
        "entities": {
            "intel", "amd", "qualcomm", "arm", "tsmc", "asml", "radeon", "ryzen", "snapdragon", "infineon"
        },
        "action_clusters": set(),
        "keywords": {
            "hardware", "semiconductor", "semiconductors", "chip", "chips", "chipset", "silicon",
            "processor", "processors", "cpu", "gpu", "soc", "wafer", "transistor", "fab",
            "fabrication", "gadget", "gadgets", "smartphone", "smartphones", "phone", "tablet",
            "display", "oled", "amoled", "screen", "keyboard", "mouse", "sensor", "sensors",
            "wearable", "smartwatch", "headset", "vr headset", "ar glasses", "camera",
            # German keywords
            "halbleiter", "prozessor", "prozessoren", "grafikkarte", "grafikkarten",
            "arbeitsspeicher", "festplatte", "ssd", "bildschirm", "laptop", "notebook",
            "kopfhörer", "elektronik", "gerät", "geräte", "tastatur", "maus", "kamera"
        }
    },
    {
        "name": "Energy & Climate",
        "emoji": "⚡",
        "slug": "energy-climate",
        "entities": {
            "epa", "siemens"
        },
        "action_clusters": set(),
        "keywords": {
            "energy", "clean energy", "renewable", "renewables", "solar", "wind power",
            "power grid", "grid", "grids", "electricity", "battery storage", "climate",
            "climate change", "emissions", "carbon", "net-zero", "global warming", "oil", "gas",
            "petroleum", "fossil fuels", "green energy", "geothermal", "environment", "water",
            "water crisis", "conservation",
            # German keywords
            "klimawandel", "klima", "klimaschutz", "erneuerbare", "erneuerbare energien",
            "energie", "energiewende", "strom", "stromnetz", "solarenergie", "photovoltaik",
            "windkraft", "windenergie", "wasserstoff", "co2", "emissionen", "treibhausgas",
            "wärmepumpe", "umwelt", "umweltschutz", "atomkraft"
        }
    },
    {
        "name": "Policy & Law",
        "emoji": "⚖️",
        "slug": "policy-law",
        "entities": {
            "doj", "ftc", "fcc", "fda", "epa", "cisa", "fbi", "eu", "european commission",
            "donald trump", "joe biden", "bundeskartellamt"
        },
        "action_clusters": {"legal_regulatory"},
        "keywords": {
            "policy", "government", "law", "lawsuit", "sued", "suing", "court", "judge", "trial",
            "regulation", "regulatory", "regulators", "legislation", "bill", "congress", "senate",
            "white house", "executive order", "ban", "banned", "fine", "fined", "penalty",
            "sanctions", "compliance", "copyright", "patent", "legal", "illegal", "attorney",
            "justice department", "antitrust",
            # German keywords
            "gesetz", "gesetze", "gesetzgebung", "gericht", "urteil", "klage", "regulierung",
            "verordnung", "kartellamt", "verbraucherschutz", "verbot", "bußgeld", "strafe",
            "urheberrecht", "rechtsprechung", "justiz", "behörde", "behoerde"
        }
    },
    {
        "name": "Crypto & Web3",
        "emoji": "₿",
        "slug": "crypto-web3",
        "entities": {
            "bitcoin", "btc", "ethereum", "eth", "solana", "coinbase", "binance", "kraken",
            "tether", "usdc", "lightning", "web3", "defi"
        },
        "action_clusters": set(),
        "keywords": {
            "bitcoin", "btc", "ethereum", "eth", "blockchain", "krypto", "kryptowährung",
            "kryptowährungen", "crypto", "cryptocurrency", "wallet", "wallets", "stablecoin",
            "stablecoins", "defi", "halving", "btc-echo", "coindesk", "lightning", "web3",
            "nft", "satoshi", "altcoin", "mining", "token"
        }
    },
    {
        "name": "Smart Home & Maker",
        "emoji": "🛠️",
        "slug": "smart-home-maker",
        "entities": {
            "smart home", "home assistant", "zigbee", "matter", "mqtt", "esp32", "arduino",
            "raspberry pi", "knx", "bambu lab", "prusa"
        },
        "action_clusters": set(),
        "keywords": {
            "smart home", "smarthome", "home assistant", "zigbee", "matter", "mqtt", "esp32",
            "arduino", "raspberry pi", "3d-druck", "3d-drucker", "3d printing", "3d printer",
            "diy", "maker", "hausautomation", "knx", "sensor", "sensoren", "microcontroller",
            "mikrocontroller", "homelab", "self-hosted", "selfhosted", "tasmota", "esphome",
            "filament"
        }
    },
    {
        "name": "World & Politics",
        "emoji": "🌍",
        "slug": "world-politics",
        "entities": {
            "bundestag", "bundesregierung", "nato", "eu", "donald trump", "joe biden"
        },
        "action_clusters": set(),
        "keywords": {
            "politik", "bundestag", "bundesregierung", "regierung", "wahl", "wahlen", "eu",
            "zoll", "zölle", "sanktion", "sanktionen", "geopolitik", "ukraine", "nato",
            "gesetz", "parliament", "election", "elections", "tariff", "tariffs", "geopolitics",
            "diplomacy", "diplomatie", "außenpolitik", "innenpolitik", "koalition", "kanzler",
            "bundeskanzler", "minister", "ministerium", "krieg", "waffenstillstand"
        }
    }
]

# Folder-name priors: (folder_keywords_tuple, topic_slug, boost, require_content_cues)
FOLDER_PRIORS: List[tuple[tuple[str, ...], str, int, bool]] = [
    (("blockchain", "crypto", "krypto", "bitcoin", "web3"), "crypto-web3", 2, False),
    (("smart home", "smarthome", "maker", "hausautomation", "3d", "diy", "homelab"), "smart-home-maker", 2, False),
    (("serien", "series", "film", "movie", "kino", "gaming", "musik", "music", "entertainment"), "media-entertainment", 2, False),
    (("podcast",), "media-entertainment", 1, True),
    (("coding", "code", "dev", "software", "programming", "tech", "linux", "open source"), "big-tech-software", 1, False),
    (("lean", "finance", "wirtschaft", "business", "markets", "börse"), "business-markets", 1, False),
    (("security", "cyber", "infosec", "privacy", "datenschutz"), "cybersecurity-privacy", 2, False),
    (("ai", "ki", "machine learning", "ml"), "ai-machine-learning", 2, False),
    (("science", "wissenschaft", "space", "raumfahrt"), "science-space", 2, False),
    (("politik", "politics", "world", "welt"), "world-politics", 1, False),
    (("energy", "energie", "klima", "climate"), "energy-climate", 2, False),
    (("mobility", "mobilität", "elektroauto", "ev"), "electric-vehicles-mobility", 2, False),
    (("hardware", "gadgets"), "hardware-gadgets", 2, False),
]

GENERAL_TOPIC: Dict[str, Any] = {
    "name": "General & Other",
    "emoji": "📰",
    "slug": "general-other",
    "entities": set(),
    "action_clusters": set(),
    "keywords": set(),
    "regex": None
}

# Compile keyword regex patterns for each topic once
for topic in TOPIC_TAXONOMY:
    sorted_kws = sorted(topic["keywords"], key=lambda k: -len(k))
    pats = [r"\b" + re.escape(kw) + r"\b" for kw in sorted_kws]
    topic["regex"] = re.compile("|".join(pats), re.IGNORECASE) if pats else None

ALL_TOPICS: List[Dict[str, Any]] = TOPIC_TAXONOMY + [GENERAL_TOPIC]
TOPIC_CATALOG: Dict[str, Dict[str, Any]] = {t["slug"]: t for t in ALL_TOPICS}

_COMPILED_FOLDER_PRIORS = [
    (
        re.compile(r"\b(?:" + "|".join(re.escape(kw) for kw in kws) + r")\b", re.IGNORECASE),
        target_slug,
        boost,
        require_cues,
    )
    for kws, target_slug, boost, require_cues in FOLDER_PRIORS
]


def classify_article_topic(article: Dict[str, Any]) -> str:
    """
    Classifies an article into the best matching topic from the taxonomy
    based on story signature entities, action clusters, keypoints, keywords,
    and optional folder_name prior.
    Returns the slug of the matched topic or 'general-other'.
    """
    sig = article.get("story_signature")
    if not sig:
        sig = generate_story_signature(article.get("title") or "", article.get("summary") or "")
        article["story_signature"] = sig

    parsed = parse_story_signature(sig)
    sig_entities = set(parsed.get("entities", []))
    sig_cluster = parsed.get("cluster", "")
    sig_keys = set(parsed.get("keys", []))

    title_raw = article.get("title") or ""
    summary_raw = article.get("summary") or ""
    all_entities = sig_entities.union(extract_entities(f"{title_raw} {summary_raw}"))

    title_clean = clean_html_text(title_raw).lower()
    summary_clean = clean_html_text(summary_raw).lower()

    folder_raw = clean_html_text(article.get("folder_name") or "").lower()
    folder_boosts: Dict[str, tuple[int, bool]] = {}
    if folder_raw:
        for pat, target_slug, boost, require_cues in _COMPILED_FOLDER_PRIORS:
            if pat.search(folder_raw):
                prev = folder_boosts.get(target_slug)
                if prev is None or boost > prev[0]:
                    folder_boosts[target_slug] = (boost, require_cues)

    best_slug = None
    best_score = 0

    for topic in TOPIC_TAXONOMY:
        score = 0

        # Entity match (+3 per entity)
        matched_entities = all_entities.intersection(topic["entities"])
        score += len(matched_entities) * 3

        # Action cluster match (+2)
        if sig_cluster and sig_cluster in topic["action_clusters"]:
            score += 2

        # Keypoints match (+2 per key)
        matched_keys = sig_keys.intersection(topic["keywords"])
        score += len(matched_keys) * 2

        # Title keyword match (+2 per match)
        if topic.get("regex"):
            title_matches = len(topic["regex"].findall(title_clean))
            score += title_matches * 2

            # Summary keyword match (+1 per match, capped at 3)
            summary_matches = len(topic["regex"].findall(summary_clean))
            score += min(summary_matches, 3) * 1

        # Optional folder_name prior
        fb = folder_boosts.get(topic["slug"])
        if fb is not None:
            boost, require_cues = fb
            if not require_cues or score > 0:
                score += boost

        if score > best_score:
            best_score = score
            best_slug = topic["slug"]

    # Minimum threshold to qualify for a specific topic
    if best_score >= 2 and best_slug:
        return best_slug
    return "general-other"


def classify_article_category(
    title: Optional[str] = "",
    summary: Optional[str] = "",
    content: Optional[str] = "",
    folder_name: Optional[str] = None,
) -> tuple[str, str, str]:
    """
    Classifies an article into a top-level category based on its title, summary, content,
    and optional folder_name prior.
    Returns (name, emoji, slug).
    """
    article = {
        "title": title or "",
        "summary": summary or (content[:500] if content else ""),
        "content": content or "",
        "folder_name": folder_name,
    }
    slug = classify_article_topic(article)
    topic_info = TOPIC_CATALOG.get(slug, GENERAL_TOPIC)
    return (topic_info["name"], topic_info["emoji"], topic_info["slug"])


async def backfill_article_categories(database, limit: int | None = None):
    """Backfills category columns for articles that do not have category assigned."""
    if limit is not None and limit <= 0:
        return
    try:
        batch_size = 500
        last_id = 0
        processed = 0
        query = "UPDATE articles SET category = ?, category_emoji = ?, category_slug = ? WHERE id = ?"

        while True:
            fetch_limit = batch_size if limit is None else min(batch_size, limit - processed)
            if fetch_limit <= 0:
                break

            rows = await database.fetch_all(
                """
                SELECT a.id, a.title, a.summary, a.content, fl.name as folder_name
                FROM articles a
                JOIN feeds f ON a.feed_id = f.id
                LEFT JOIN folders fl ON f.folder_id = fl.id
                WHERE (a.category IS NULL OR a.category_slug IS NULL) AND a.id > ?
                ORDER BY a.id ASC
                LIMIT ?
                """,
                (last_id, fetch_limit),
            )
            if not rows:
                break

            updates = []
            for r in rows:
                cat_name, cat_emoji, cat_slug = classify_article_category(
                    r.get('title'),
                    r.get('summary'),
                    r.get('content'),
                    folder_name=r.get('folder_name'),
                )
                updates.append((cat_name, cat_emoji, cat_slug, r['id']))

            if hasattr(database, "execute_many"):
                await database.execute_many(query, updates)
            elif getattr(database, "_conn", None) is not None:
                await database._conn.executemany(query, updates)
                await database._conn.commit()
            else:
                for params in updates:
                    await database.execute(query, params)

            last_id = rows[-1]['id']
            processed += len(rows)

            if len(rows) < fetch_limit or (limit is not None and processed >= limit):
                break
            await asyncio.sleep(0)
    except Exception as e:
        logger.warning(f"Notice during article category backfill: {e}")


async def build_interest_board(db, max_groups: int = 5) -> Dict[str, Any]:
    """
    Builds an Interest Board grouping unread and starred (read-later) articles into top topical clusters.
    
    1. Fetches unread or starred articles ((a.is_read = 0 OR a.is_starred = 1)) with feed details.
    2. Deduplicates by cluster_id (selecting highest-scored unread / earliest representative).
    3. Uses persisted category_slug (falling back to classification with folder prior if NULL).
    4. Selects top max_groups topics by user relevance, capturing remaining/unmatched
       articles in 'General & Other 📰' so no unread or read-later items are lost.
    5. Caps each group to max 25 articles, sorted by interest_score DESC then published_at DESC.
    """
    has_folders_row = await db.fetch_one(
        "SELECT 1 FROM sqlite_master WHERE type='table' AND name='folders'"
    )
    folder_select = ", fl.name as folder_name" if has_folders_row else ""
    folder_join = "LEFT JOIN folders fl ON f.folder_id = fl.id" if has_folders_row else ""

    query = f"""
        SELECT a.*, 
               f.title as feed_title,
               f.favicon_url as feed_favicon_url
               {folder_select},
               (SELECT COUNT(*) FROM articles ac WHERE ac.cluster_id = a.cluster_id) as cluster_count,
               (SELECT GROUP_CONCAT(DISTINCT f2.title) 
                FROM articles ac2 
                JOIN feeds f2 ON ac2.feed_id = f2.id 
                WHERE ac2.cluster_id = a.cluster_id AND ac2.id != a.id) as other_cluster_sources
        FROM articles a
        LEFT JOIN feeds f ON a.feed_id = f.id
        {folder_join}
        WHERE (a.is_read = 0 OR a.is_starred = 1)
        ORDER BY a.is_read ASC, a.interest_score DESC, datetime(COALESCE(a.published_at, a.fetched_at)) ASC, a.id ASC
    """
    raw_items = await db.fetch_all(query)
    if not raw_items:
        return {"groups": []}

    # Deduplicate by cluster_id (representative earliest/highest-scored unread item per cluster)
    items: List[Dict[str, Any]] = []
    seen_clusters: Set[int] = set()
    for item in raw_items:
        cid = item.get("cluster_id")
        if cid is not None:
            if cid in seen_clusters:
                continue
            seen_clusters.add(cid)
        items.append(item)

    likely_threshold, high_threshold, _, _ = await get_likelihood_thresholds(db)

    # Group articles using persisted category_slug (with folder fallback if NULL)
    grouped_articles: Dict[str, List[Dict[str, Any]]] = {t["slug"]: [] for t in ALL_TOPICS}

    for item in items:
        item["is_read"] = bool(item.get("is_read", 0))
        item["is_starred"] = bool(item.get("is_starred", 0))
        item["feed_title"] = decode_html_text(item.get("feed_title")) or "Feed"
        item["title"] = decode_html_text(item.get("title"))
        item["summary"] = decode_html_text(item.get("summary"))
        if item.get("author"):
            item["author"] = decode_html_text(item.get("author"))
        if item.get("content"):
            item["content"] = decode_html_text(item.get("content"))

        raw_sources = item.pop("other_cluster_sources", None)
        if raw_sources:
            item["cluster_sources"] = [decode_html_text(s.strip()) for s in raw_sources.split(",") if s.strip()]
        else:
            item["cluster_sources"] = []

        item["cluster_count"] = item.get("cluster_count") or 1
        item["interest_score"] = float(item.get("interest_score") or 0.0)
        item["likelihood_tier"] = compute_likelihood_tier(item["interest_score"], likely_threshold, high_threshold)
        item["user_vote"] = int(item.get("user_vote") or 0)
        item["audio_url"] = item.get("audio_url")
        item["audio_duration"] = item.get("audio_duration")
        if "score_reasons" not in item or item["score_reasons"] is None:
            item["score_reasons"] = []

        persisted_slug = item.get("category_slug")
        if persisted_slug and persisted_slug in TOPIC_CATALOG:
            slug = persisted_slug
            topic_info = TOPIC_CATALOG[slug]
            item["category"] = item.get("category") or topic_info["name"]
            item["category_emoji"] = item.get("category_emoji") or topic_info["emoji"]
            item["category_slug"] = slug
        else:
            c_name, c_emoji, c_slug = classify_article_category(
                item.get("title"),
                item.get("summary"),
                item.get("content"),
                folder_name=item.get("folder_name"),
            )
            item["category"] = c_name
            item["category_emoji"] = c_emoji
            item["category_slug"] = c_slug
            slug = c_slug

        grouped_articles[slug].append(item)

    # Identify specific topics with articles
    specific_slugs_with_articles = [
        t["slug"] for t in TOPIC_TAXONOMY if len(grouped_articles[t["slug"]]) > 0
    ]

    def topic_relevance_key(slug: str):
        arts = grouped_articles.get(slug, [])
        if not arts:
            return (0, 0.0, 0.0, 0)
        # 1. Number of high/medium likelihood articles
        high_or_med = sum(1 for a in arts if a.get("likelihood_tier") in ("high", "medium"))
        # 2. Sum of interest scores
        sum_score = sum(float(a.get("interest_score") or 0.0) for a in arts)
        # 3. Peak interest score
        max_score = max(float(a.get("interest_score") or 0.0) for a in arts)
        # 4. Total count of articles
        count = len(arts)
        return (high_or_med, sum_score, max_score, count)

    # Rank specific topics by user relevance first
    specific_slugs_with_articles.sort(key=topic_relevance_key, reverse=True)

    general_articles = grouped_articles.get("general-other", [])

    if max_groups <= 0:
        max_groups = 5

    # Determine which topics are selected
    if len(specific_slugs_with_articles) + (1 if general_articles else 0) <= max_groups:
        # Everything fits within the requested max_groups limit
        selected_slugs = list(specific_slugs_with_articles)
        if general_articles:
            selected_slugs.append("general-other")
    else:
        if max_groups == 1:
            # When max_groups is 1, pick the single most relevant group
            candidates = list(specific_slugs_with_articles)
            if general_articles:
                candidates.append("general-other")
            candidates.sort(key=topic_relevance_key, reverse=True)
            selected_slugs = candidates[:1]
        else:
            num_specific_slots = max_groups - 1
            selected_specific = specific_slugs_with_articles[:num_specific_slots]
            unselected_specific = specific_slugs_with_articles[num_specific_slots:]

            # Fold remaining articles from unselected specific topics into General & Other
            for s in unselected_specific:
                grouped_articles["general-other"].extend(grouped_articles[s])

            selected_slugs = list(selected_specific)
            if grouped_articles["general-other"]:
                selected_slugs.append("general-other")

    # Build the final response list of groups
    groups = []
    for slug in selected_slugs:
        topic_info = TOPIC_CATALOG[slug]
        articles_in_group = grouped_articles[slug]

        # Sort by interest_score DESC, published_at DESC
        sorted_articles = sorted(
            articles_in_group,
            key=lambda a: (
                float(a.get("interest_score") or 0.0),
                str(a.get("published_at") or "")
            ),
            reverse=True
        )

        capped_articles = sorted_articles[:25]
        groups.append({
            "name": topic_info["name"],
            "emoji": topic_info["emoji"],
            "slug": topic_info["slug"],
            "article_count": len(capped_articles),
            "articles": capped_articles
        })

    return {"groups": groups}
