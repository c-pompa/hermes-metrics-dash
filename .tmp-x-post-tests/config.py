"""Configuration loader with defaults."""

import json
import os
from pathlib import Path
from typing import Optional, List, Dict, Any

# Base project directory — adjust if running from different location
PROJECT_DIR = Path(__file__).parent.parent
CONFIG_DIR = PROJECT_DIR / "config"


def resolve_db_path() -> Path:
    """Resolve the canonical database path, honoring an optional override."""
    configured_path = os.environ.get("X_POST_REVIEWER_DB_PATH", "").strip()
    if not configured_path:
        return PROJECT_DIR / "data" / "x_posts.sqlite"

    path = Path(configured_path).expanduser()
    return path if path.is_absolute() else PROJECT_DIR / path


DB_PATH = resolve_db_path()
MAX_RESULTS_PER_FETCH = int(os.environ.get("X_POST_REVIEWER_MAX_RESULTS", "100"))

# LM Studio configuration
LM_STUDIO_URL = os.environ.get("LM_STUDIO_URL", "http://localhost:1234")
DEFAULT_MODEL = os.environ.get("LM_STUDIO_MODEL", "qwen3.6-35b-a3b")


def load_json_file(filename: str) -> Any:
    """Load and parse a JSON file from the config directory."""
    filepath = CONFIG_DIR / filename
    if not filepath.exists():
        return None
    
    try:
        with open(filepath, 'r') as f:
            return json.load(f)
    except (json.JSONDecodeError, IOError) as e:
        print(f"Warning: Could not load {filepath}: {e}")
        return None


# --- Default Groups Configuration ---

DEFAULT_GROUPS = [
    # KEEP groups (content you want to save)
    {
        "id": "ai_ml",
        "label": "AI/Machine Learning",
        "decision": "keep",
        "keywords": ["LLM", "GPT", "Claude", "Gemini", "deep learning", "neural network", 
                     "transformer", "fine-tune", "RLHF", "DPO", "GRPO", "model", "AI"]
    },
    {
        "id": "gpu_hardware",
        "label": "GPU/Hardware",
        "decision": "keep",
        "keywords": ["GPU", "RTX", "NVIDIA", "AMD", "H100", "A100", "vulkan", "CUDA", 
                     "tensor core", "TPU", "M4", "Apple Silicon"]
    },
    {
        "id": "devops_infra",
        "label": "DevOps/Infrastructure",
        "decision": "keep",
        "keywords": ["docker", "kubernetes", "K8s", "vllm", "llama.cpp", "Ollama", 
                     "HuggingFace", "gitlab", "CI/CD", "cloud", "AWS", "GCP"]
    },
    {
        "id": "sports",
        "label": "Sports",
        "decision": "keep",
        "keywords": ["soccer", "football", "basketball", "baseball", "tennis", 
                     "Formula 1", "F1", "NBA", "NFL", "Premier League", "MLS",
                     "champions league", "World Cup", "Olympics", "athletics"]
    },
    {
        "id": "business_tech",
        "label": "Business/Tech Strategy",
        "decision": "keep",
        "keywords": ["startup", "funding", "venture capital", "pricing", "market", 
                     "SaaS", "B2B", "AI infrastructure", "agent"]
    },
    # REMOVE groups (content you want to filter out)
    {
        "id": "politics",
        "label": "Politics/News",
        "decision": "remove",
        "keywords": ["election", "campaign", "democrat", "republican", "congress", 
                     "senate", "political", "voting", "bipartisan"]
    },
    {
        "id": "celebrity_gossip",
        "label": "Celebrity/Gossip",
        "decision": "remove",
        "keywords": ["actor", "movie star", "influencer", "celebrity", "Hollywood", 
                     "red carpet", "award show"]
    },
    {
        "id": "personal_opinion",
        "label": "Personal Opinion/Thoughts",
        "decision": "remove",
        "keywords": ["just thinking", "my opinion is", "I feel like", "personally believe"]
    },
]


def _normalize_partitioned_config(raw: Dict) -> List[Dict]:
    """Convert partitioned schema ('keep', 'remove', 'review') to flat groups list."""
    groups = []
    for section in ("keep", "remove", "review"):
        if section in raw and isinstance(raw[section], list):
            for item in raw[section]:
                # Add decision from section name if not present
                item.setdefault("decision", section if section != "review" else "review")
                groups.append(item)
    return groups


def get_groups() -> List[Dict[str, Any]]:
    """Load groups from config file or use defaults.

    Supports two schemas:
    1. Legacy list format: [{"id": "...", "decision": "keep", ...}, ...]
    2. Partitioned format: {"keep": [...], "remove": [...], "review": [...]}
    """
    # Try loading custom categories.json
    custom = load_json_file("categories.json")
    
    if not custom:
        return DEFAULT_GROUPS
    
    # Handle legacy list format (backward compatible)
    if isinstance(custom, list):
        return custom
    
    # Handle partitioned format (new schema)
    if isinstance(custom, dict):
        normalized = _normalize_partitioned_config(custom)
        if normalized:
            return normalized
    
    return DEFAULT_GROUPS


def load_categories() -> List[Dict[str, Any]]:
    """Compatibility alias for callers that load the configured groups."""
    return get_groups()


def get_keep_groups() -> List[Dict[str, Any]]:
    """Return only groups with decision='keep'."""
    return [g for g in get_groups() if g.get("decision") == "keep"]


def get_remove_groups() -> List[Dict[str, Any]]:
    """Return only groups with decision='remove'."""
    return [g for g in get_groups() if g.get("decision") == "remove"]
