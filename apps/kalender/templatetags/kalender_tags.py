from django import template

register = template.Library()

ART_ICON = {
    "montage": "hammer",
    "aufmass": "ruler",
    "kunde": "users",
    "lieferung": "truck",
    "wartung": "wrench",
    "intern": "briefcase",
    "abwesend": "ban",
}


@register.filter
def art_icon(art):
    return ART_ICON.get(art, "calendar")


@register.filter
def minuten_h(minuten):
    try:
        minuten = int(minuten)
    except (TypeError, ValueError):
        return ""
    h, m = divmod(minuten, 60)
    return f"{h}:{m:02d} h"
