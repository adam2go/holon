"""Holon: a shared ledger for coding agents, and an office to watch them work in."""
from importlib import metadata

try:
    __version__ = metadata.version("holon-os")
except metadata.PackageNotFoundError:  # running from a plain checkout
    __version__ = "dev"
