import contextlib
import io
import json
import tempfile
import unittest
from pathlib import Path
from urllib import error

from lowcode_client import LowcodeError
from probe_deepseek import probe_models
from test_lowcode_client import FakeOpener


class ProbeTests(unittest.TestCase):
    def setUp(self):
        self.directory = tempfile.TemporaryDirectory()
        self.addCleanup(self.directory.cleanup)
        self.path = Path(self.directory.name) / "model-check.json"
        self.path.write_text(json.dumps({"api_key": "FAKE_ONLY_FOR_TESTS"}), encoding="utf-8")

    def test_only_fixed_official_get_and_ids_are_returned(self):
        opener = FakeOpener(b'{"data":[{"id":"deepseek-flash"},{"id":"deepseek-v4-pro"}]}', content_type="application/json")
        result = probe_models(self.path, opener=opener)
        req, timeout = opener.calls[0]
        self.assertEqual(req.full_url, "https://api.deepseek.com/models")
        self.assertEqual(req.get_method(), "GET")
        self.assertIsNone(req.data)
        self.assertEqual(result["models"], ["deepseek-flash", "deepseek-v4-pro"])
        self.assertTrue(result["deepseek_flash_listed"])
        self.assertNotIn("FAKE_ONLY_FOR_TESTS", json.dumps(result))

    def test_http_error_does_not_echo_credential_or_body(self):
        for code in (401, 404):
            opener = FakeOpener(failure=error.HTTPError("", code, "FAKE_ONLY_FOR_TESTS", {}, None))
            result = probe_models(self.path, opener=opener)
            self.assertEqual(result["http_status"], code)
            self.assertNotIn("FAKE_ONLY_FOR_TESTS", json.dumps(result))
            self.assertEqual(len(opener.calls), 1)

    def test_no_legacy_configuration_fallback(self):
        self.path.unlink()
        with self.assertRaises(LowcodeError):
            probe_models(self.path, opener=FakeOpener())

    def test_invalid_or_blank_key_stops_before_request(self):
        for key in ("", "Bearer dummy", "bad\nkey"):
            self.path.write_text(json.dumps({"api_key": key}), encoding="utf-8")
            opener = FakeOpener()
            with self.assertRaises(LowcodeError):
                probe_models(self.path, opener=opener)
            self.assertEqual(opener.calls, [])
