"""Egress policy for external sources (EDS-9, decision record section 3.1).

Every external connection goes through :func:`resolve_checked`, which resolves
the host once and validates **every** address against the policy:

* public unicast addresses are allowed;
* private ranges (RFC 1918, ``100.64.0.0/10``, ``fc00::/7``) only inside the
  operator-managed ``DATA_SOURCE_ALLOWED_CIDRS``;
* loopback only when ``DATA_SOURCE_ALLOW_LOOPBACK_FOR_TESTS=true`` and
  ``APP_ENV`` is ``test`` or ``development`` (refused at start-up otherwise);
* link-local, cloud metadata, unspecified, multicast, broadcast and reserved
  addresses are always refused, also inside the allowlist. IPv4-mapped and
  NAT64 IPv6 addresses are classified by their embedded IPv4 address.

One refused address fails the attempt with ``egress_refused``. Nothing here
logs a host name or an address.
"""

from __future__ import annotations

import ipaddress
import socket
from collections.abc import Callable, Sequence
from dataclasses import dataclass
from typing import Final

from app.datasources.errors import SourceError

IPAddress = ipaddress.IPv4Address | ipaddress.IPv6Address
IPNetwork = ipaddress.IPv4Network | ipaddress.IPv6Network

MAX_ALLOWED_CIDRS: Final = 50
MAX_RESOLVED: Final = 16

METADATA_ADDRESSES: Final = frozenset(
    ipaddress.ip_address(a)
    for a in ("169.254.169.254", "169.254.170.2", "fd00:ec2::254", "100.100.100.200")
)
_ALWAYS_REFUSED: Final[tuple[IPNetwork, ...]] = tuple(
    ipaddress.ip_network(n)
    for n in (
        "0.0.0.0/8",
        "169.254.0.0/16",
        "224.0.0.0/4",
        "240.0.0.0/4",
        "255.255.255.255/32",
        "::/128",
        "fe80::/10",
        "ff00::/8",
    )
)
_PRIVATE: Final[tuple[IPNetwork, ...]] = tuple(
    ipaddress.ip_network(n)
    for n in (
        "10.0.0.0/8",
        "172.16.0.0/12",
        "192.168.0.0/16",
        "100.64.0.0/10",
        "198.18.0.0/15",
        "fc00::/7",
    )
)
_LOOPBACK: Final[tuple[IPNetwork, ...]] = tuple(
    ipaddress.ip_network(n) for n in ("127.0.0.0/8", "::1/128")
)
_NAT64: Final = ipaddress.ip_network("64:ff9b::/96")
TEST_ENVIRONMENTS: Final = frozenset({"test", "development"})

Resolver = Callable[[str, int], Sequence[str]]


def _embedded(address: IPAddress) -> IPAddress:
    if isinstance(address, ipaddress.IPv6Address):
        if address.ipv4_mapped is not None:
            return address.ipv4_mapped
        if address in _NAT64:
            return ipaddress.IPv4Address(int(address) & 0xFFFFFFFF)
    return address


def _within(address: IPAddress, networks: Sequence[IPNetwork]) -> bool:
    return any(address.version == net.version and address in net for net in networks)


def parse_allowed_cidrs(values: Sequence[str]) -> tuple[IPNetwork, ...]:
    """Parse the operator allowlist; refuse entries that touch refused ranges."""
    if len(values) > MAX_ALLOWED_CIDRS:
        raise ValueError(f"must list at most {MAX_ALLOWED_CIDRS} networks")
    out: list[IPNetwork] = []
    for raw in values:
        try:
            net = ipaddress.ip_network(raw.strip(), strict=True)
        except ValueError:
            raise ValueError("must be CIDR networks such as 10.20.0.0/16") from None
        refused = _ALWAYS_REFUSED + _LOOPBACK
        if any(net.version == r.version and net.overlaps(r) for r in refused):
            raise ValueError(
                "must not overlap loopback, link-local, metadata or reserved ranges"
            )
        if any(_within(m, (net,)) for m in METADATA_ADDRESSES):
            raise ValueError("must not include a cloud metadata address")
        out.append(net)
    return tuple(out)


@dataclass(frozen=True)
class EgressPolicy:
    """The effective policy, read once from Python's environment."""

    allowed_cidrs: tuple[IPNetwork, ...] = ()
    loopback_for_tests: bool = False
    mongodb_hostnames: bool = False

    def describe(self) -> dict[str, object]:
        """REST 1.2.0 ``EgressPolicy`` (read-only view for ADMIN screens)."""
        return {
            "allowedCidrs": [str(n) for n in self.allowed_cidrs],
            "loopbackForTests": self.loopback_for_tests,
            "mongodbHostnames": self.mongodb_hostnames,
        }

    def check_address(self, address: IPAddress) -> None:
        """Raise ``egress_refused`` unless ``address`` may be reached."""
        candidate = _embedded(address)
        if candidate in METADATA_ADDRESSES or address in METADATA_ADDRESSES:
            raise SourceError("egress_refused")
        if _within(candidate, _ALWAYS_REFUSED) or candidate.is_reserved:
            raise SourceError("egress_refused")
        if candidate.is_multicast or candidate.is_unspecified:
            raise SourceError("egress_refused")
        if candidate.is_link_local:
            raise SourceError("egress_refused")
        if _within(candidate, _LOOPBACK) or candidate.is_loopback:
            if not self.loopback_for_tests:
                raise SourceError("egress_refused")
            return
        if _within(candidate, _PRIVATE) or candidate.is_private:
            if not _within(candidate, self.allowed_cidrs):
                raise SourceError("egress_refused")
            return
        if not candidate.is_global:
            raise SourceError("egress_refused")

    def is_loopback(self, address: IPAddress) -> bool:
        candidate = _embedded(address)
        return _within(candidate, _LOOPBACK)


def build_policy(
    *,
    app_env: str,
    allowed_cidrs: Sequence[str],
    loopback_for_tests: bool,
    mongodb_egress_enforced: bool,
) -> EgressPolicy:
    """Start-up validation: the loopback flag is refused outside test/dev."""
    if loopback_for_tests and app_env not in TEST_ENVIRONMENTS:
        raise ValueError(
            "DATA_SOURCE_ALLOW_LOOPBACK_FOR_TESTS is allowed only with APP_ENV "
            "test or development"
        )
    return EgressPolicy(
        allowed_cidrs=parse_allowed_cidrs(allowed_cidrs),
        loopback_for_tests=loopback_for_tests,
        mongodb_hostnames=mongodb_egress_enforced,
    )


def system_resolver(host: str, port: int) -> Sequence[str]:
    infos = socket.getaddrinfo(host, port, type=socket.SOCK_STREAM)
    return [str(info[4][0]) for info in infos]


def literal_address(host: str) -> IPAddress | None:
    try:
        return ipaddress.ip_address(host.strip("[]"))
    except ValueError:
        return None


def resolve_checked(
    policy: EgressPolicy,
    host: str,
    port: int,
    *,
    resolver: Resolver = system_resolver,
) -> tuple[IPAddress, ...]:
    """Resolve ``host`` once and validate every address (DNS rebinding guard).

    ``localhost`` is resolved like any name, so its addresses must pass the
    loopback rule. Resolution failure is ``unreachable``.
    """
    literal = literal_address(host)
    if literal is not None:
        policy.check_address(literal)
        return (literal,)
    try:
        raw = list(resolver(host, port))
    except (OSError, UnicodeError):
        raise SourceError("unreachable") from None
    addresses: list[IPAddress] = []
    for text in raw[: MAX_RESOLVED * 4]:
        try:
            address = ipaddress.ip_address(text.split("%", 1)[0])
        except ValueError:
            raise SourceError("egress_refused") from None
        if address not in addresses:
            addresses.append(address)
    if not addresses:
        raise SourceError("unreachable")
    for address in addresses:
        policy.check_address(address)
    return tuple(addresses[:MAX_RESOLVED])
