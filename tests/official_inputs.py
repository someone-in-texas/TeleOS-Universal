"""Exercise the opt-in public input command with the offline fork fixtures."""
from contextlib import ExitStack
import http.client
from io import BytesIO
import json
from pathlib import Path
import stat
import sys
import tempfile
import time
import unittest
from unittest.mock import Mock, patch
from urllib.parse import unquote

sys.dont_write_bytecode = True
sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools"))
import official
from contract import bundle
from contract.safety import sha


class Response(BytesIO):
    def __init__(self, data, status=200, **headers):
        super().__init__(data)
        self.status = status
        self.getheader = headers.get


class PublicInputs(unittest.TestCase):
    def setUp(self):
        self.stack = ExitStack()
        self.addCleanup(self.stack.close)
        self.root = Path(self.stack.enter_context(tempfile.TemporaryDirectory(
            prefix="input review ", dir=official.PROJECT / ".local/tmp")))
        self.client = Mock()
        self.https = self.stack.enter_context(patch.object(http.client, "HTTPSConnection", return_value=self.client))

    def test_public_list(self):
        doc = official.inputs()
        names = official.package_files(doc)
        _, home = official.home_files()
        self.assertEqual((len(names), len(home)), (70, 11))
        self.assertEqual(set(names) & set(home), {"LICENSE", "NOTICE"})
        self.assertTrue(all(n.startswith(("Cartridges/CometRun/", "Controllers/", "Shops/Game Gallery/"))
                            or n in ("LICENSE", "NOTICE") for n in names))
        with patch.object(official, "home_files", return_value=({}, {**home, "NOTICE": "0" * 64})):
            with self.assertRaisesRegex(ValueError, "inconsistent shared notices"):
                official.inputs()
        with self.assertRaises(ValueError):
            official.prepare(self.root, doc)
        self.https.assert_not_called()
        self.assertFalse(list(self.root.iterdir()))

    def test_network(self):
        name, data = "Shops/Game Gallery/NOTICE", b"source"
        self.client.getresponse.return_value = Response(data)
        self.assertEqual(official.download({name: sha(data)}), {name: data})
        self.https.assert_called_once_with("raw.githubusercontent.com", timeout=15)
        self.client.request.assert_called_once_with("GET", "/someone-in-texas/TeleOS-for-Mac/" +
            official.REVISION + "/Shops/Game%20Gallery/NOTICE", headers={"Accept-Encoding": "identity"})
        self.client.close.assert_called_once()
        for response in (Response(data, 302), Response(data, 404), Response(data, 429), Response(data, 206),
                         Response(data, **{"Content-Encoding": "gzip"}), Response(data, **{"Content-Length": "7"}),
                         Response(b"x" * 8)):
            self.client.getresponse.return_value = response
            with self.assertRaises(ValueError):
                official.receive(self.client, name, 7, time.monotonic() + 10)
        self.client.getresponse.return_value = Response(data)
        with self.assertRaisesRegex(ValueError, "deadline"):
            official.receive(self.client, name, 7, 0)
        with patch.object(official, "TOTAL_LIMIT", 10):
            self.client.getresponse.side_effect = [Response(data), Response(data)]
            with self.assertRaisesRegex(ValueError, "too large"):
                official.download({"LICENSE": sha(data), "NOTICE": sha(data)})

    def prepare_fixture(self):
        # Preserve the production checks. Substitute a tiny reviewed document,
        # inputs and expected output digest only inside this test process.
        doc = bundle.profile("fork")
        doc["id"] = "official"
        for item in doc["resources"] + doc["notices"]:
            item["root"] = "mac"
        profile = self.root / "sample.json"
        profile.write_text(json.dumps(doc), encoding="utf-8")
        self.stack.enter_context(patch.object(bundle, "OFFICIAL", profile))
        fixtures = bundle.BASE / "fixtures"
        plan = bundle.plan(doc, {"mac": fixtures})
        self.stack.enter_context(patch.dict(official.APPROVED, official=sha(plan.content)))
        raw = {name: (fixtures / name).read_bytes() for name in official.package_files(doc)}

        official.write_inputs(self.root / "reference/mac/bundle", raw, raw)
        self.assertEqual(official.prepare(self.root, doc), 0)
        self.assertFalse((self.root / "out").exists())
        self.https.assert_not_called()

        def reply():
            path = self.client.request.call_args.args[1].split(official.REVISION + "/", 1)[1]
            return Response(raw[unquote(path)])

        self.client.getresponse.side_effect = reply
        return lambda fetch=None: official.prepare(self.root, doc, fetch)

    def test_download_reuse_and_changes(self):
        prepare = self.prepare_fixture()
        self.assertEqual(prepare(official.download), 8)
        self.assertEqual(self.client.request.call_count, 8)
        self.assertEqual(prepare(), 0)
        self.assertEqual(prepare(self.fail), 0)
        self.assertFalse(list((self.root / ".local/inputs").iterdir()))
        path = self.root / "out/official/Legal/NOTICE"
        path.write_bytes(b"changed")
        with self.assertRaises(ValueError):
            prepare(self.fail)
        self.assertEqual(path.read_bytes(), b"changed")
        legacy = self.root / ".local/inputs/home/NOTICE"
        legacy.parent.mkdir()
        legacy.write_bytes(b"preserve")
        (self.root / "out/official").rename(self.root / "other")
        self.assertEqual(prepare(official.download), 8)
        self.assertEqual(prepare(), 0)
        self.assertEqual(legacy.read_bytes(), b"preserve")

    def test_reject_nested_repositories_and_reparse_points_before_fetch(self):
        prepare = self.prepare_fixture()
        local = self.root / ".local"
        local.mkdir()
        (local / ".git").write_text("marker")
        with self.assertRaises(ValueError):
            prepare(self.fail)
        (local / ".git").unlink()
        # Keep normal directory resolution and vary only the Windows attribute.
        # The CLI test also creates and verifies a real directory link.
        inputs = local / "inputs"
        inputs.mkdir()
        lstat = Path.lstat

        def attributes(path):
            info = lstat(path)
            if path == inputs:
                return Mock(st_mode=info.st_mode, st_file_attributes=stat.FILE_ATTRIBUTE_REPARSE_POINT)
            return info

        with patch.object(Path, "lstat", attributes), self.assertRaisesRegex(ValueError, "linked directory"):
            prepare(self.fail)
        self.assertFalse(list(inputs.iterdir()))

    def test_failed_transfer_leaves_no_partial_selection(self):
        prepare = self.prepare_fixture()
        for problem in (Response(b"bad digest"), TimeoutError(), http.client.IncompleteRead(b"")):
            self.client.getresponse.side_effect = [problem]
            with self.assertRaises((ValueError, OSError, http.client.HTTPException)):
                prepare(official.download)
            self.assertFalse(list((self.root / ".local/inputs").iterdir()))
            self.assertFalse(list((self.root / "out").iterdir()))
        occupied = self.root / "out/official"
        occupied.mkdir()
        (occupied / "keep").write_bytes(b"original")
        with self.assertRaises((ValueError, OSError)):
            prepare(self.fail)
        self.assertEqual((occupied / "keep").read_bytes(), b"original")


if __name__ == "__main__":
    unittest.main()
