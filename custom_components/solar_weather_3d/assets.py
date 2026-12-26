"""Identifiant des fichiers de l'interface, placé dans leur adresse : une mise à jour n'est jamais servie depuis un cache."""
from __future__ import annotations

import hashlib
import os


def build_id(folder: str) -> str:
    h = hashlib.sha1()
    for root, dirs, files in os.walk(folder):
        dirs.sort()
        for name in sorted(files):
            path = os.path.join(root, name)
            h.update(os.path.relpath(path, folder).encode())
            with open(path, "rb") as f:
                h.update(f.read())
    return h.hexdigest()[:10]
