import json
import unittest
from unittest import mock


import forwarder

LINK = json.dumps({"deviceName": "Christians-Mini", "peers": [{"deviceIdentifier": "fb02", "deviceName": "DESKTOP"}]})
PS = json.dumps([{"identifier": "qwen", "deviceIdentifier": "fb02"}, {"identifier": "gemma", "deviceIdentifier": None}])


class DeviceMapTest(unittest.TestCase):
    def test_keeps_names_when_link_status_fails(self):
        link_ok = [True]

        def lms(args, **_):
            if args[1] == "link":
                if not link_ok[0]:
                    raise OSError("lms link status timed out")
                return LINK.encode()
            return PS.encode()

        devices = forwarder.DeviceMap()
        with mock.patch.object(forwarder.subprocess, "check_output", side_effect=lms):
            self.assertEqual(devices.snapshot(), {"qwen": "DESKTOP", "gemma": "Christians-Mini"})
            link_ok[0] = False
            devices._polled = 0.0
            self.assertEqual(devices.snapshot(), {"qwen": "DESKTOP", "gemma": "Christians-Mini"})


if __name__ == "__main__":
    unittest.main()
