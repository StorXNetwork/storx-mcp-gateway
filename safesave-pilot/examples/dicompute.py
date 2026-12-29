"""Example: save a report after operator confirmation (demo by default)."""
from safesave import SafeSave
service = SafeSave()
report = "# Research report\nExample generated text.\n"
if input(f"Save report to {service.settings.mode} vault {service.settings.bucket}? [y/N] ").lower() == "y":
    print(service.save_text("research.md", report))
