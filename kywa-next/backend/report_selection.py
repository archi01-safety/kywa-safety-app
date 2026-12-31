"""Apply KYWA display order only after authorization and sheet validation."""
from unicodedata import normalize


def _fold(text):
    return normalize('NFC', text).lower()


def select_rows(rows, keyword, order):
    needle = _fold(keyword.strip())
    items = [r for r in rows if not needle or any(
        needle in _fold(r['before'].get(field) or '') for field in ('location', 'scenario')
    )]
    items.sort(key=lambda r: r['id'])
    items.sort(key=lambda r: r['created_at'], reverse=bool(order))
    if order in ('low', 'high'):
        items.sort(key=lambda r: (r.get('after') or r['before'])['score'], reverse=order == 'high')
    return items
