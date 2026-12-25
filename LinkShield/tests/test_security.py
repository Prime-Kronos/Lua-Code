import ipaddress

import pytest

from app import is_public_ip, normalize_url


@pytest.mark.parametrize(
    ("raw", "expected"),
    [
        ("example.com", "https://example.com/"),
        ("https://Example.COM/path?q=1#fragment", "https://example.com/path?q=1"),
        ("http://example.com", "http://example.com/"),
        ("https://example.com:443/a", "https://example.com:443/a"),
    ],
)
def test_normalize_url(raw, expected):
    assert normalize_url(raw) == expected


@pytest.mark.parametrize(
    "raw",
    [
        "ftp://example.com",
        "javascript:alert(1)",
        "http://127.0.0.1",
        "http://user:pass@example.com",
        "http://example.com:8080",
        "https://example.com:bad",
        "https://",
    ],
)
def test_reject_invalid_or_unsupported_url(raw):
    with pytest.raises(ValueError):
        normalize_url(raw)


@pytest.mark.parametrize(
    "address",
    ["127.0.0.1", "10.0.0.1", "169.254.1.1", "::1", "fc00::1", "fe80::1"],
)
def test_private_and_local_addresses_are_blocked(address):
    assert not is_public_ip(address)


@pytest.mark.parametrize("address", ["1.1.1.1", "8.8.8.8", "2606:4700:4700::1111"])
def test_public_addresses_are_allowed(address):
    assert is_public_ip(address)
