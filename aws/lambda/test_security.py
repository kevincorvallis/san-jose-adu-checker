import json
import unittest
from unittest.mock import Mock, patch

import handler
import usage_limits
from usage_limits import RequestError
from botocore.exceptions import ClientError


def request(body):
    return {"httpMethod": "POST", "body": json.dumps(body),
            "requestContext": {"identity": {"sourceIp": "192.0.2.1"}}}


class SecurityTests(unittest.TestCase):
    @patch.object(handler, "ADUChecker")
    @patch.object(handler, "reserve_usage")
    def test_invalid_addresses_never_use_quota_or_upstreams(self, quota, checker):
        for value in [None, {}, 42, "", "x" * 251, "1 Test St\nsecond line"]:
            with self.subTest(value_type=type(value).__name__):
                result = handler.lambda_handler(request({"address": value}), None)
                self.assertEqual(result["statusCode"], 400)
        quota.assert_not_called()
        checker.assert_not_called()

    @patch.object(handler, "ADUChecker")
    @patch.object(handler, "reserve_usage")
    def test_bad_body_type_and_size_do_not_reach_services(self, quota, checker):
        for raw in ["[]", "null", "{", "x" * 5501]:
            result = handler.lambda_handler({"httpMethod": "POST", "body": raw}, None)
            self.assertIn(result["statusCode"], [400, 413])
        quota.assert_not_called()
        checker.assert_not_called()

    @patch.object(handler, "ADUChecker")
    @patch.object(handler, "reserve_usage", side_effect=RequestError("Usage controls unavailable", 503))
    def test_store_failure_blocks_expensive_check(self, quota, checker):
        self.assertEqual(handler.lambda_handler(request({"address": "1 Test St, San Jose, CA"}), None)["statusCode"], 503)
        checker.assert_not_called()

    @patch.object(handler, "ADUChecker")
    @patch.object(handler, "reserve_usage", side_effect=RequestError("Usage limit reached", 429, 60))
    def test_quota_exhaustion_has_retry_header(self, quota, checker):
        result = handler.lambda_handler(request({"address": "1 Test St, San Jose, CA"}), None)
        self.assertEqual(result["statusCode"], 429)
        self.assertEqual(result["headers"]["Retry-After"], "60")
        checker.assert_not_called()

    @patch.object(handler, "ADUChecker")
    @patch.object(handler, "reserve_usage")
    def test_allowed_request_reserves_before_property_check(self, quota, checker):
        checker.return_value.run_all_checks.return_value = {"checks": {}}
        calls = Mock()
        calls.attach_mock(quota, "reserve")
        calls.attach_mock(checker, "checker")
        result = handler.lambda_handler(request({"address": "  1 Test St, San Jose, CA  "}), None)
        self.assertEqual(result["statusCode"], 200)
        self.assertEqual(calls.mock_calls[0][0], "reserve")
        checker.return_value.run_all_checks.assert_called_once_with("1 Test St, San Jose, CA")

    @patch.object(handler, "reserve_usage")
    def test_preflight_and_other_methods_never_consume_quota(self, quota):
        self.assertEqual(handler.lambda_handler({"httpMethod": "OPTIONS"}, None)["statusCode"], 200)
        self.assertEqual(handler.lambda_handler({"httpMethod": "GET"}, None)["statusCode"], 405)
        quota.assert_not_called()

    @patch.object(handler, "ADUChecker", side_effect=RuntimeError("sensitive internal detail"))
    @patch.object(handler, "reserve_usage")
    def test_service_errors_do_not_disclose_details(self, quota, checker):
        result = handler.lambda_handler(request({"address": "1 Test St, San Jose, CA"}), None)
        self.assertEqual(result["statusCode"], 500)
        self.assertNotIn("sensitive", result["body"])

    def test_production_geospatial_helpers_remain_available(self):
        self.assertEqual(handler.encode_geohash(0, 0, 5), "s0000")
        square = [[0, 0], [2, 0], [2, 2], [0, 2], [0, 0]]
        self.assertTrue(handler.point_in_polygon((1, 1), square))
        self.assertFalse(handler.point_in_polygon((3, 3), square))


class UsageTests(unittest.TestCase):
    env = {"USAGE_TABLE": "test-usage", "USAGE_HASH_SECRET": "x" * 48}

    def test_missing_controls_reject_before_store_access(self):
        client = Mock()
        for env in [{}, {"USAGE_TABLE": "test", "USAGE_HASH_SECRET": "short"},
                    dict(self.env, CLIENT_DAILY_LIMIT="0")]:
            with self.assertRaises(RequestError) as caught:
                usage_limits.reserve_usage(request({}), env=env, client=client)
            self.assertEqual(caught.exception.status, 503)
        client.transact_write_items.assert_not_called()

    def test_forwarded_headers_do_not_supply_client_identity(self):
        client = Mock()
        event = {"headers": {"x-forwarded-for": "192.0.2.2"}, "requestContext": {}}
        with self.assertRaises(RequestError) as caught:
            usage_limits.reserve_usage(event, env=self.env, client=client)
        self.assertEqual(caught.exception.status, 503)
        client.transact_write_items.assert_not_called()

    def test_ipv6_host_rotation_shares_one_atomic_reservation(self):
        reservations = []
        for ip in ["2001:db8:1:2::1", "2001:db8:1:2::9999"]:
            event = request({})
            event["requestContext"]["identity"]["sourceIp"] = ip
            client = Mock()
            usage_limits.reserve_usage(event, env=self.env, client=client, now=1000)
            reservations.append(client.transact_write_items.call_args.kwargs)
        self.assertEqual(reservations[0], reservations[1])
        self.assertEqual(len(reservations[0]["TransactItems"]), 3)

    def test_quota_failure_and_store_error_both_block(self):
        for code, reasons, expected in [
            ("TransactionCanceledException", [{"Code": "ConditionalCheckFailed"}], 429),
            ("AccessDeniedException", [], 503),
            ("TransactionCanceledException", [{"Code": "TransactionConflict"}], 503),
        ]:
            client = Mock()
            client.transact_write_items.side_effect = ClientError(
                {"Error": {"Code": code}, "CancellationReasons": reasons}, "TransactWriteItems")
            with self.assertRaises(RequestError) as caught:
                usage_limits.reserve_usage(request({}), env=self.env, client=client, now=1000)
            self.assertEqual(caught.exception.status, expected)


if __name__ == "__main__":
    unittest.main()
