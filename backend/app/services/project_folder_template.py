LEGACY_PROJECT_FOLDER_STRUCTURE_VERSION = 1
CURRENT_PROJECT_FOLDER_STRUCTURE_VERSION = 2


# These names remain the immutable legacy exports for callers that do not pass
# a structure version and for all projects created before version 2.
PROJECT_FOLDER_TEMPLATE = [
    {"sort_order": 1, "name": "Angebote", "folder_key": "angebote", "visible_for_roles": ["admin", "project_manager", "office"]},
    {"sort_order": 2, "name": "Nachtragsangebote", "folder_key": "nachtragsangebote", "visible_for_roles": ["admin", "project_manager", "office"]},
    {"sort_order": 3, "name": "Aufträge", "folder_key": "auftraege", "visible_for_roles": ["admin", "project_manager", "office"]},
    {"sort_order": 4, "name": "Leistungsverzeichnis", "folder_key": "leistungsverzeichnis", "visible_for_roles": ["admin", "project_manager", "office"]},
    {"sort_order": 5, "name": "Terminplan", "folder_key": "terminplan", "visible_for_roles": ["admin", "project_manager", "office", "monteur"]},
    {"sort_order": 6, "name": "Schriftverkehr", "folder_key": "schriftverkehr", "visible_for_roles": ["admin", "project_manager", "office"]},
    {"sort_order": 7, "name": "Rechnungen", "folder_key": "rechnungen", "visible_for_roles": ["admin", "project_manager", "office"]},
    {"sort_order": 8, "name": "Aufmass", "folder_key": "aufmass", "visible_for_roles": ["admin", "project_manager", "office", "monteur"]},
    {"sort_order": 9, "name": "Dokumentation", "folder_key": "dokumentation", "visible_for_roles": ["admin", "project_manager", "office", "monteur"]},
    {"sort_order": 10, "name": "Zeichnungen", "folder_key": "zeichnungen", "visible_for_roles": ["admin", "project_manager", "office", "monteur"]},
    {"sort_order": 11, "name": "Lieferantenbestellungen", "folder_key": "lieferantenbestellungen", "visible_for_roles": ["admin", "project_manager", "office"]},
    {"sort_order": 12, "name": "Fremdangebote", "folder_key": "fremdangebote", "visible_for_roles": ["admin", "project_manager", "office"]},
    {"sort_order": 13, "name": "Lagerbestellungen", "folder_key": "lagerbestellungen", "visible_for_roles": ["admin", "project_manager", "office"]},
    {"sort_order": 14, "name": "Fotos", "folder_key": "fotos", "visible_for_roles": ["admin", "project_manager", "office", "monteur"]},
    {"sort_order": 15, "name": "Mails", "folder_key": "mails", "visible_for_roles": ["admin", "project_manager", "office"]},
]

PROJECT_FOLDER_TEMPLATE_BY_KEY = {folder["folder_key"]: folder for folder in PROJECT_FOLDER_TEMPLATE}

# Child folders that are part of the standard SharePoint project structure but do
# not appear as separate entries in the left-hand project-file navigation.
PROJECT_FOLDER_NESTED_TEMPLATE = [
    {
        "parent_folder_key": "aufmass",
        "name": "8.1 Zusatzaufträge",
        "folder_key": "zusatzauftraege",
    },
]

PROJECT_FOLDER_NESTED_TEMPLATE_BY_KEY = {
    folder["folder_key"]: folder for folder in PROJECT_FOLDER_NESTED_TEMPLATE
}


SUBCONTRACTOR_FOLDER_KEY = "nachunternehmer"
PREVIOUS_V2_FOLDER_NAMES = {
    "lagerbestellungen": "11_Lagerbestellungen",
    "fotos": "12_Fotos",
    "mails": "13_Mails",
}

PROJECT_FOLDER_TEMPLATE_V2 = [
    {"sort_order": 1, "name": "Angebote", "folder_key": "angebote", "visible_for_roles": ["admin", "project_manager", "office"]},
    {"sort_order": 2, "name": "Aufträge", "folder_key": "auftraege", "visible_for_roles": ["admin", "project_manager", "office"]},
    {"sort_order": 3, "name": "Leistungsverzeichnis", "folder_key": "leistungsverzeichnis", "visible_for_roles": ["admin", "project_manager", "office"]},
    {"sort_order": 4, "name": "Terminplan", "folder_key": "terminplan", "visible_for_roles": ["admin", "project_manager", "office", "monteur"]},
    {"sort_order": 5, "name": "Rechnungen", "folder_key": "rechnungen", "visible_for_roles": ["admin", "project_manager", "office"]},
    {"sort_order": 6, "name": "Aufmaß", "folder_key": "aufmass", "visible_for_roles": ["admin", "project_manager", "office", "monteur"]},
    {"sort_order": 7, "name": "Dokumentation", "folder_key": "dokumentation", "visible_for_roles": ["admin", "project_manager", "office", "monteur"]},
    {"sort_order": 8, "name": "Zeichnungen", "folder_key": "zeichnungen", "visible_for_roles": ["admin", "project_manager", "office", "monteur"]},
    {"sort_order": 9, "name": "Lieferantenbestellungen", "folder_key": "lieferantenbestellungen", "visible_for_roles": ["admin", "project_manager", "office"]},
    {"sort_order": 10, "name": "Fremdangebote", "folder_key": "fremdangebote", "visible_for_roles": ["admin", "project_manager", "office"]},
    {"sort_order": 11, "name": "Nachunternehmer", "folder_key": SUBCONTRACTOR_FOLDER_KEY, "visible_for_roles": ["admin", "project_manager", "office"]},
    {"sort_order": 12, "name": "Lagerbestellungen", "folder_key": "lagerbestellungen", "visible_for_roles": ["admin", "project_manager", "office"]},
    {"sort_order": 13, "name": "Fotos", "folder_key": "fotos", "visible_for_roles": ["admin", "project_manager", "office", "monteur"]},
    {"sort_order": 14, "name": "Mails", "folder_key": "mails", "visible_for_roles": ["admin", "project_manager", "office"]},
]

# Access follows the logical key, independent of the numbering in each version.
PROJECT_FOLDER_ROLES_BY_KEY = {
    folder["folder_key"]: folder["visible_for_roles"]
    for template in (PROJECT_FOLDER_TEMPLATE, PROJECT_FOLDER_TEMPLATE_V2)
    for folder in template
}

PROJECT_FOLDER_NESTED_TEMPLATE_V2 = [
    {"parent_folder_key": "angebote", "name": "1. Nachtragsangebote", "folder_key": "nachtragsangebote"},
    {"parent_folder_key": "aufmass", "name": "1. Zusatzaufträge", "folder_key": "zusatzauftraege"},
    {"parent_folder_key": "aufmass", "name": "2. Kilopositionen", "folder_key": "kilopositionen"},
    {"parent_folder_key": "aufmass", "name": "3. Lieferscheine", "folder_key": "lieferscheine"},
    {"parent_folder_key": "dokumentation", "name": "1. Zeitenlisten", "folder_key": "zeitenlisten"},
]


def get_project_folder_templates(version: int | None = LEGACY_PROJECT_FOLDER_STRUCTURE_VERSION) -> list[dict]:
    if version in (None, LEGACY_PROJECT_FOLDER_STRUCTURE_VERSION):
        return PROJECT_FOLDER_TEMPLATE
    if version == CURRENT_PROJECT_FOLDER_STRUCTURE_VERSION:
        return PROJECT_FOLDER_TEMPLATE_V2
    raise ValueError(f"Unsupported project folder structure version: {version}")


def get_nested_project_folder_templates(
    version: int | None = LEGACY_PROJECT_FOLDER_STRUCTURE_VERSION,
) -> list[dict]:
    if version in (None, LEGACY_PROJECT_FOLDER_STRUCTURE_VERSION):
        return PROJECT_FOLDER_NESTED_TEMPLATE
    if version == CURRENT_PROJECT_FOLDER_STRUCTURE_VERSION:
        return PROJECT_FOLDER_NESTED_TEMPLATE_V2
    raise ValueError(f"Unsupported project folder structure version: {version}")


def standard_child_keys_by_name(version: int | None, parent_key: str) -> dict[str, str]:
    return {
        child["name"]: child["folder_key"]
        for child in get_nested_project_folder_templates(version)
        if child["parent_folder_key"] == parent_key
    }
