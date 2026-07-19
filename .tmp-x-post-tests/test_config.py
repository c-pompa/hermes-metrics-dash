import os
import unittest
from pathlib import Path
from unittest.mock import patch

from src import config


class DatabasePathConfigTests(unittest.TestCase):
    def test_classifier_category_loader_matches_group_config(self):
        self.assertEqual(config.load_categories(), config.get_groups())

    def test_fetch_limit_is_available_to_pipeline(self):
        self.assertGreater(config.MAX_RESULTS_PER_FETCH, 0)

    @patch.dict(os.environ, {}, clear=True)
    def test_default_database_is_in_data_directory(self):
        self.assertEqual(
            config.resolve_db_path(),
            config.PROJECT_DIR / "data" / "x_posts.sqlite",
        )

    @patch.dict(os.environ, {"X_POST_REVIEWER_DB_PATH": "state/reviewer.sqlite"})
    def test_relative_override_resolves_from_project_root(self):
        self.assertEqual(
            config.resolve_db_path(),
            config.PROJECT_DIR / "state" / "reviewer.sqlite",
        )

    def test_absolute_override_is_preserved(self):
        path = Path("/tmp/x-post-reviewer.sqlite")
        with patch.dict(os.environ, {"X_POST_REVIEWER_DB_PATH": str(path)}):
            self.assertEqual(config.resolve_db_path(), path)


if __name__ == "__main__":
    unittest.main()
