"""SQLite persistence layer for posts, classifications, and human decisions."""

import sqlite3
from contextlib import contextmanager
from datetime import datetime
from typing import List, Dict, Optional, Any
from .config import DB_PATH


def _get_connection() -> sqlite3.Connection:
    """Get a database connection with row factory enabled."""
    DB_PATH.parent.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(DB_PATH)
    conn.row_factory = sqlite3.Row
    # Enable WAL mode for better concurrency
    conn.execute("PRAGMA journal_mode=WAL")
    return conn


@contextmanager
def get_db():
    """Context manager for database connections."""
    conn = _get_connection()
    try:
        yield conn
        conn.commit()
    except Exception:
        conn.rollback()
        raise
    finally:
        conn.close()


def init_db():
    """Initialize database schema. Idempotent - safe to call multiple times."""
    with get_db() as conn:
        cursor = conn.cursor()
        
        # Posts table
        cursor.execute("""
            CREATE TABLE IF NOT EXISTS posts (
                id TEXT PRIMARY KEY,              -- X post ID
                text TEXT,                        -- Tweet/post content
                author_id TEXT,                   -- Author's X user ID
                author_username TEXT,             -- Author's username
                created_at TIMESTAMP,            -- When the post was created
                fetched_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                media_urls TEXT,                  -- JSON array of media URLs
                reply_count INTEGER DEFAULT 0,
                retweet_count INTEGER DEFAULT 0,
                like_count INTEGER DEFAULT 0
            )
        """)
        
        # Classifications table - stores all classification results per post
        cursor.execute("""
            CREATE TABLE IF NOT EXISTS classifications (
                id TEXT PRIMARY KEY,              -- Unique ID: {post_id}_{classifier_type}
                post_id TEXT REFERENCES posts(id),
                classifier_type TEXT,             -- 'lm_studio', 'keyword_fallback'
                group_id TEXT,                    -- Primary assigned group
                confidence REAL,                  -- Confidence score (0.0-1.0)
                all_scores TEXT,                  -- JSON: {group_id: confidence, ...}
                lm_studio_raw TEXT,               -- Raw response for debugging
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
            )
        """)
        
        # Human decisions table - stores user's review actions
        cursor.execute("""
            CREATE TABLE IF NOT EXISTS human_decisions (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                post_id TEXT REFERENCES posts(id),
                action TEXT,                      -- 'keep', 'delete', 'move'
                new_group_id TEXT,                -- If moving to different group
                notes TEXT,                       -- User notes
                decided_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
            )
        """)
        
        # Indexes for common queries
        cursor.execute("""
            CREATE INDEX IF NOT EXISTS idx_classifications_post ON classifications(post_id)
        """)
        cursor.execute("""
            CREATE INDEX IF NOT EXISTS idx_classifications_group ON classifications(group_id)
        """)
        cursor.execute("""
            CREATE INDEX IF NOT EXISTS idx_decisions_post ON human_decisions(post_id)
        """)


def insert_or_update_post(post_data: Dict[str, Any]) -> str:
    """Insert or update a post. Returns the post ID."""
    with get_db() as conn:
        cursor = conn.cursor()
        
        # Convert media_urls to JSON string if it's a list
        media = post_data.get('media_urls')
        if isinstance(media, list):
            import json
            post_data['media_urls'] = json.dumps(media)
        
        cursor.execute("""
            INSERT OR REPLACE INTO posts 
                (id, text, author_id, author_username, created_at, media_urls,
                 reply_count, retweet_count, like_count)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
        """, (
            post_data['id'],
            post_data.get('text', ''),
            post_data.get('author_id'),
            post_data.get('author_username'),
            post_data.get('created_at'),
            post_data.get('media_urls'),
            post_data.get('reply_count', 0),
            post_data.get('retweet_count', 0),
            post_data.get('like_count', 0)
        ))
        
        return post_data['id']


def insert_classification(classification: Dict[str, Any]) -> str:
    """Insert a classification record. Returns the classification ID."""
    import json
    
    with get_db() as conn:
        cursor = conn.cursor()
        
        # Convert all_scores to JSON string if dict
        scores = classification.get('all_scores')
        if isinstance(scores, dict):
            classification['all_scores'] = json.dumps(scores)
        
        class_id = f"{classification['post_id']}_{classification['classifier_type']}"
        
        cursor.execute("""
            INSERT OR REPLACE INTO classifications
                (id, post_id, classifier_type, group_id, confidence, all_scores, lm_studio_raw)
            VALUES (?, ?, ?, ?, ?, ?, ?)
        """, (
            class_id,
            classification['post_id'],
            classification['classifier_type'],
            classification.get('group_id'),
            classification.get('confidence', 0.0),
            classification.get('all_scores'),
            classification.get('lm_studio_raw')
        ))
        
        return class_id


def record_decision(post_id: str, action: str, new_group_id: Optional[str] = None, 
                    notes: Optional[str] = "") -> int:
    """Record a human decision. Returns the decision ID."""
    with get_db() as conn:
        cursor = conn.cursor()
        cursor.execute("""
            INSERT INTO human_decisions (post_id, action, new_group_id, notes)
            VALUES (?, ?, ?, ?)
        """, (post_id, action, new_group_id, notes))
        
        decision_id = cursor.lastrowid
        return int(decision_id) if decision_id else 0


def get_post(post_id: str) -> Optional[Dict[str, Any]]:
    """Get a single post by ID."""
    with get_db() as conn:
        cursor = conn.cursor()
        row = cursor.execute("SELECT * FROM posts WHERE id = ?", (post_id,)).fetchone()
        
        if not row:
            return None
        
        # Parse media_urls back from JSON string
        import json
        record = dict(row)
        if record.get('media_urls'):
            try:
                record['media_urls'] = json.loads(record['media_urls'])
            except (json.JSONDecodeError, TypeError):
                pass
        
        return record


def get_posts_with_classifications(limit: int = 100, offset: int = 0, 
                                    group_filter: Optional[str] = None) -> List[Dict[str, Any]]:
    """Get posts with their primary classification. Supports filtering by group."""
    import json
    
    with get_db() as conn:
        cursor = conn.cursor()
        
        # Get posts with their best (highest confidence) classification
        query = """
            SELECT p.*, 
                   c.group_id, c.confidence, c.classifier_type, c.all_scores
            FROM posts p
            JOIN classifications c ON p.id = c.post_id
            WHERE c.id IN (
                SELECT sub.c_id FROM (
                    SELECT id as c_id, confidence FROM classifications WHERE post_id = p.id
                    ORDER BY confidence DESC LIMIT 1
                ) sub
            )
        """
        
        params: list = []
        
        if group_filter:
            query += " AND c.group_id = ?"
            params.append(group_filter)
        
        query += " ORDER BY p.created_at DESC LIMIT ? OFFSET ?"
        params.extend([limit, offset])
        
        rows = cursor.execute(query, params).fetchall()
        results = []
        
        for row in rows:
            record = dict(row)
            
            # Parse all_scores from JSON string
            if record.get('all_scores'):
                try:
                    record['all_scores'] = json.loads(record['all_scores'])
                except (json.JSONDecodeError, TypeError):
                    pass
            
            results.append(record)
        
        return results


def get_unreviewed_posts(limit: int = 100, group_filter: Optional[str] = None) -> List[Dict[str, Any]]:
    """Get posts that have no human decision yet."""
    import json
    
    with get_db() as conn:
        cursor = conn.cursor()
        
        query = """
            SELECT p.*, 
                   c.group_id, c.confidence, c.classifier_type, c.all_scores
            FROM posts p
            LEFT JOIN human_decisions h ON p.id = h.post_id
            JOIN classifications c ON p.id = c.post_id
            WHERE h.id IS NULL
              AND c.id IN (
                  SELECT sub.c_id FROM (
                      SELECT id as c_id, confidence FROM classifications WHERE post_id = p.id
                      ORDER BY confidence DESC LIMIT 1
                  ) sub
              )
        """
        
        params: list = [limit]
        
        if group_filter:
            query += " AND c.group_id = ?"
            params.append(group_filter)
        
        query += " ORDER BY p.created_at DESC LIMIT ?"
        
        # Execute query with params (including limit + optional group_filter)
        rows = cursor.execute(query, params).fetchall()
        results = []
        
        for row in rows:
            record = dict(row)
            
            if record.get('all_scores'):
                try:
                    record['all_scores'] = json.loads(record['all_scores'])
                except (json.JSONDecodeError, TypeError):
                    pass
            
            results.append(record)
        
        return results


def get_post_decision(post_id: str) -> Optional[Dict[str, Any]]:
    """Get the most recent human decision for a post."""
    with get_db() as conn:
        cursor = conn.cursor()
        row = cursor.execute(
            "SELECT * FROM human_decisions WHERE post_id = ? ORDER BY decided_at DESC LIMIT 1",
            (post_id,)
        ).fetchone()
        
        return dict(row) if row else None


def get_statistics() -> Dict[str, Any]:
    """Get summary statistics for the database."""
    with get_db() as conn:
        cursor = conn.cursor()
        
        stats: Dict[str, Any] = {}
        
        # Total posts
        stats['total_posts'] = cursor.execute("SELECT COUNT(*) FROM posts").fetchone()[0]
        
        # Posts by group
        rows = cursor.execute("""
            SELECT c.group_id, COUNT(*) as count
            FROM classifications c
            JOIN (
                SELECT post_id, MAX(confidence) as max_conf
                FROM classifications
                GROUP BY post_id
            ) best ON c.post_id = best.post_id AND c.confidence = best.max_conf
            GROUP BY c.group_id
        """).fetchall()
        
        stats['by_group'] = {row['group_id']: row['count'] for row in rows}
        
        # Posts with decisions
        stats['reviewed'] = cursor.execute("SELECT COUNT(*) FROM human_decisions").fetchone()[0]
        stats['unreviewed'] = stats['total_posts'] - stats['reviewed']
        
        return stats


def delete_post(post_id: str) -> bool:
    """Delete a post and all its associated records."""
    with get_db() as conn:
        cursor = conn.cursor()
        
        # Delete classifications, decisions, then the post itself (cascade via triggers or explicit deletes)
        cursor.execute("DELETE FROM classifications WHERE post_id = ?", (post_id,))
        cursor.execute("DELETE FROM human_decisions WHERE post_id = ?", (post_id,))
        result = cursor.execute("DELETE FROM posts WHERE id = ?", (post_id,))
        
        return result.rowcount > 0
