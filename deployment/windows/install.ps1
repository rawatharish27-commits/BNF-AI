$ErrorActionPreference = "Stop"
python --version
python -m venv .venv
.\.venv\Scripts\Activate.ps1
python -m pip install --upgrade pip
pip install -e ".[api,test]"
pytest -q
