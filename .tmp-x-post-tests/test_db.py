import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from src import db


class DatabaseInitializationTests(unittest.TestCase):
    def setUp(self):
        self.temp_dir = tempfile.TemporaryDirectory()
        self.db_path = Path(self.temp_dir.name) / "nested" / "x_posts.sqlite"
        self.db_path_patch = patch.object(db, "DB_PATH", self.db_path)
        self.db_path_patch.start()

    def tearDown(self):
        self.db_path_patch.stop()
        self.temp_dir.cleanup()

    def test_init_db_creates_parent_directory(self):
        db.init_db()

        self.assertTrue(self.db_path.exists())

    def test_statistics_preserve_inserted_records(self):
        db.init_db()
        db.insert_or_update_post({"id": "post-1", "text": "AI systems"})
        db.insert_classification(
            {
                "post_id": "post-1",
                "classifier_type": "keyword",
                "group_id": "ai_ml",
                "confidence": 0.9,
            }
        )

        stats = db.get_statistics()

        self.assertEqual(stats["total_posts"], 1)
        self.assertEqual(stats["by_group"], {"ai_ml": 1})
        self.assertEqual(stats["reviewed"], 0)
        self.assertEqual(stats["unreviewed"], 1)


if __name__ == "__main__":
    unittest.main()
