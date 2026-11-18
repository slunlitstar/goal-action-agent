"""Offline tests: recorded console candidates + synthetic official SSE events."""
import contextlib
import copy
import io
import json
import tempfile
import unittest
from email.message import Message
from pathlib import Path
from unittest.mock import patch
from urllib import error

import invoke_lowcode
from lowcode_client import (LowcodeConfig, LowcodeError, LowcodeInitialPlanner,
                            _NoRedirect, build_payload, iter_sse, parse_page_output,
                            parse_workflow_stream, strict_json, validate_candidate)
from serialize_candidate import main as serialize

ROOT = Path(__file__).resolve().parent


def fixture(name):
    return strict_json((ROOT / "examples" / name).read_text(encoding="utf-8"))


def sse(event, data=None):
    return ("data: " + json.dumps({"event": event, "data": data or {}}, ensure_ascii=False) + "\n\n").encode()


def finished(candidate, status=None):
    return sse("workflow_finished", {"status": status or {"code": 1, "desc": "succeeded"},
                "outputs": {"responseContent": json.dumps(candidate, ensure_ascii=False)}})


class FakeResponse(io.BytesIO):
    def __init__(self, body, content_type="text/event-stream", status=200):
        super().__init__(body)
        self.status = status
        self.headers = Message()
        self.headers["Content-Type"] = content_type


class FakeOpener:
    def __init__(self, body=b"", *, failure=None, content_type="text/event-stream", status=200):
        self.calls = []
        self.body, self.failure = body, failure
        self.content_type, self.status = content_type, status

    def open(self, req, timeout):
        self.calls.append((req, timeout))
        if self.failure:
            raise self.failure
        return FakeResponse(self.body, self.content_type, self.status)


class LowcodeTests(unittest.TestCase):
    def setUp(self):
        self.context = fixture("normal.input.json")["context"]
        self.candidate = fixture("normal.observed.candidate.json")

    def test_payload_is_workflow_inputs_context(self):
        self.assertEqual(strict_json(build_payload(self.context)), {"inputs": {"context": self.context}})

    def test_three_recorded_branches_validate(self):
        for name in ("normal", "infeasible", "clarification"):
            with self.subTest(name=name):
                context = fixture(name + ".input.json")["context"]
                candidate = fixture(name + ".observed.candidate.json")
                self.assertEqual(validate_candidate(candidate, context), candidate)

    def test_serializer_preserves_three_branches_and_empty_arrays(self):
        for name in ("normal", "infeasible", "clarification"):
            with self.subTest(name=name):
                candidate = fixture(name + ".observed.candidate.json")
                serialized = serialize(copy.deepcopy(candidate))
                self.assertEqual(set(serialized), {"candidate_json"})
                self.assertEqual(strict_json(serialized["candidate_json"]), candidate)

    def test_serializer_escapes_ascii_quotes_backslashes_and_newlines(self):
        self.candidate["summary"] = '中文 "quote" \\path\n第二行'
        self.assertEqual(strict_json(serialize(self.candidate)["candidate_json"]), self.candidate)

    def test_page_e2e_record_parses(self):
        parsed = parse_page_output(fixture("normal.e2e.normalized-response.json"), self.context)
        self.assertEqual(parsed["outcome"], "feasible")
        self.assertEqual(sum(t["estimated_minutes"] for t in parsed["tasks"]), 90)

    def test_sse_three_branches_with_unicode_byte_splits_and_bom(self):
        for name in ("normal", "infeasible", "clarification"):
            candidate = fixture(name + ".observed.candidate.json")
            body = b"\xef\xbb\xbf: heartbeat\r\n\r\n" + finished(candidate) + sse("end")
            chunks = [body[n:n + 1] for n in range(len(body))]
            self.assertEqual(parse_workflow_stream(chunks), candidate)

    def test_multiline_sse_data_and_crlf_boundaries(self):
        record = 'event: test\r\ndata: {"a":\r\ndata: 1}\r\n\r\n'.encode()
        events = list(iter_sse([record[n:n + 1] for n in range(len(record))]))
        self.assertEqual(events, [("test", '{"a":\n1}')])

    def test_middle_node_and_reasoning_are_never_candidates(self):
        body = sse("message", {"text": json.dumps(self.candidate), "reasoning_content": "IGNORE"})
        body += sse("node_finished", {"outputs": self.candidate}) + sse("end")
        with self.assertRaises(LowcodeError):
            parse_workflow_stream([body])

    def test_failure_waiting_and_error_after_final_rejected(self):
        cases = [finished(self.candidate, {"code": 2, "desc": "failed"}) + sse("end"),
                 finished(self.candidate, {"code": 1, "desc": "waiting"}) + sse("end"),
                 sse("node_wait"), sse("exception"), sse("error"),
                 finished(self.candidate) + sse("error") + sse("end")]
        for body in cases:
            with self.subTest(body=body[:40]), self.assertRaises(LowcodeError):
                parse_workflow_stream([body])

    def test_truncated_or_multiple_final_events_rejected(self):
        cases = [finished(self.candidate), finished(self.candidate)[:-1],
                 finished(self.candidate) + finished(self.candidate) + sse("end")]
        for body in cases:
            with self.assertRaises(LowcodeError):
                parse_workflow_stream([body])

    def test_invalid_json_utf8_duplicate_keys_and_response_limit(self):
        for body in [b"data: {bad}\n\n", b"data: \xff\n\n", b'data: {"event":"end","event":"message"}\n\n']:
            with self.assertRaises(LowcodeError):
                parse_workflow_stream([body])
        with self.assertRaises(LowcodeError):
            parse_workflow_stream([finished(self.candidate)], max_bytes=10)
        for text in ['{"x":NaN}', '{"x":1,"x":2}', '```json\n{}\n```']:
            with self.assertRaises(LowcodeError):
                strict_json(text)

    def test_summary_only_double_encoded_and_string_arrays_rejected(self):
        for value in [self.candidate["summary"], json.dumps(json.dumps(self.candidate))]:
            with self.assertRaises(LowcodeError):
                parse_page_output({"responseContent": value})
        broken = copy.deepcopy(self.candidate)
        broken["tasks"] = json.dumps(broken["tasks"])
        with self.assertRaises(LowcodeError):
            validate_candidate(broken)

    def test_schema_and_branch_mismatch_rejected(self):
        mutations = [lambda c: c.update(extra="bad"), lambda c: c.update(tasks=[]),
                     lambda c: c.update(questions=["unexpected"]),
                     lambda c: c["tasks"][0].update(required="true"),
                     lambda c: c["tasks"][0].update(estimated_minutes=True),
                     lambda c: c["tasks"][0].update(scheduled_date="2026-02-30")]
        for mutate in mutations:
            bad = copy.deepcopy(self.candidate)
            mutate(bad)
            with self.assertRaises(LowcodeError):
                validate_candidate(bad, self.context)

    def test_daily_capacity_missing_budget_unknown_occupancy_and_deadline(self):
        for change in ("overbook", "missing_budget", "unknown_occupancy", "past_deadline", "duplicate_date"):
            context = copy.deepcopy(self.context)
            if change == "overbook":
                context["availability"][0]["available_minutes"] = 59
            elif change == "missing_budget":
                del context["availability"][0]["available_minutes"]
            elif change == "unknown_occupancy":
                del context["availability"][0]["existing_occupancy_minutes"]
            elif change == "past_deadline":
                context["goal"]["deadline"] = "2026-11-17"
            else:
                context["availability"].append(context["availability"][0])
            with self.subTest(change=change), self.assertRaises(LowcodeError):
                validate_candidate(self.candidate, context)

    def test_single_mock_http_request_headers_and_final_candidate(self):
        opener = FakeOpener(sse("workflow_started") + finished(self.candidate) + sse("end"))
        config = LowcodeConfig("https://example.invalid/runtimes/agent-arts-lowcode/invocations", "FAKE_TEST_KEY")
        self.assertNotIn("FAKE_TEST_KEY", repr(config))
        self.assertEqual(LowcodeInitialPlanner(config, opener=opener).generate_initial_plan(self.context), self.candidate)
        self.assertEqual(len(opener.calls), 1)
        req, timeout = opener.calls[0]
        headers = {k.lower(): v for k, v in req.header_items()}
        self.assertEqual(headers["authorization"], "Bearer FAKE_TEST_KEY")
        self.assertEqual(headers["x-invoke-mode"], "published")
        self.assertEqual(len(headers["x-hw-agentarts-session-id"]), 36)
        self.assertEqual(strict_json(req.data), {"inputs": {"context": self.context}})

    def test_http_failures_no_retry_no_body_echo(self):
        failures = [error.HTTPError("https://example.invalid", 401, "FAKE_TEST_KEY", {}, None),
                    error.URLError("FAKE_TEST_KEY"), TimeoutError("FAKE_TEST_KEY")]
        config = LowcodeConfig("https://example.invalid/runtimes/new-lowcode/invocations", "FAKE_TEST_KEY")
        for failure in failures:
            opener = FakeOpener(failure=failure)
            with self.assertRaises(LowcodeError) as caught:
                LowcodeInitialPlanner(config, opener=opener).generate_initial_plan(self.context)
            self.assertNotIn("FAKE_TEST_KEY", str(caught.exception))
            self.assertEqual(len(opener.calls), 1)
        with self.assertRaises(LowcodeError):
            LowcodeInitialPlanner(config, opener=FakeOpener(b"{}", content_type="application/json")).generate_initial_plan(self.context)

    def test_timeout_is_not_success(self):
        config = LowcodeConfig("https://example.invalid/runtimes/new-lowcode/invocations", "FAKE_TEST_KEY")
        opener = FakeOpener(finished(self.candidate) + sse("end"))
        with patch("lowcode_client.time.monotonic", side_effect=[0, 61]):
            with self.assertRaises(LowcodeError):
                LowcodeInitialPlanner(config, opener=opener).generate_initial_plan(self.context)
        self.assertEqual(len(opener.calls), 1)

    def test_bad_url_headers_and_redirect_rejected(self):
        for url in ["http://example.invalid/runtimes/x/invocations", "https://user:pass@example.invalid/runtimes/x/invocations",
                    "https://example.invalid/runtimes/x/invocations?q=secret", "https://example.invalid/InvokeChat",
                    "https://example.invalid:bad/runtimes/x/invocations",
                    "https://example.invalid/runtimes/x/invocations\n"]:
            with self.assertRaises(LowcodeError):
                LowcodeConfig(url, "FAKE_TEST_KEY")
        with self.assertRaises(LowcodeError):
            LowcodeConfig("https://example.invalid/runtimes/x/invocations", "secret\nHeader: injected")
        with self.assertRaises(LowcodeError):
            LowcodeConfig("https://example.invalid/runtimes/x/invocations", "请填写密钥")
        with self.assertRaises(LowcodeError):
            _NoRedirect().redirect_request(None, None, 302, "", {}, "https://other.invalid")

    def test_cli_default_is_offline_and_live_needs_explicit_opt_in(self):
        with patch.object(LowcodeInitialPlanner, "generate_initial_plan", side_effect=AssertionError("network")):
            with contextlib.redirect_stdout(io.StringIO()) as output:
                self.assertEqual(invoke_lowcode.main([]), 0)
            self.assertEqual(strict_json(output.getvalue())["network_requests"], 0)
            with contextlib.redirect_stdout(io.StringIO()):
                self.assertEqual(invoke_lowcode.main(["--live"]), 2)

    def test_private_initializer_never_overwrites(self):
        with tempfile.TemporaryDirectory() as directory:
            config_path = Path(directory) / ".private" / "lowcode.config.json"
            with patch.object(invoke_lowcode, "PRIVATE_CONFIG", config_path), contextlib.redirect_stdout(io.StringIO()):
                self.assertEqual(invoke_lowcode.main(["--init-config"]), 0)
                config_path.write_text("USER_CONFIG_UNCHANGED", encoding="utf-8")
                self.assertEqual(invoke_lowcode.main(["--init-config"]), 0)
                self.assertEqual(config_path.read_text(), "USER_CONFIG_UNCHANGED")


if __name__ == "__main__":
    unittest.main()
