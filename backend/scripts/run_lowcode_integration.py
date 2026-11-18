"""Run a local low-code integration workspace with an explicit NEW database.

No credentials are copied, no model call is made at startup, and defaults remain
unchanged. Generating a proposal in the UI calls the deployed paid-capable API.
"""
import argparse
import os
import sys
from pathlib import Path


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--config", required=True, type=Path)
    parser.add_argument("--database", required=True, type=Path)
    parser.add_argument("--port", type=int, default=8000)
    args = parser.parse_args()
    database = args.database.resolve()
    if database.exists():
        parser.error("联调数据库必须使用新文件；不会覆盖已有业务数据。")
    if not args.config.is_file():
        parser.error("独立低代码配置文件不存在。")
    database.parent.mkdir(parents=True, exist_ok=True)
    backend = Path(__file__).resolve().parents[1]
    sys.path.insert(0, str(backend))
    os.environ.update({
        "APP_LOAD_DOTENV": "false", "APP_ENV": "development",
        "PLANNER_PROVIDER": "lowcode", "LOWCODE_CONFIG_FILE": str(args.config.resolve()),
        "DATABASE_URL": "sqlite:///" + database.as_posix(), "APP_ACCESS_PASSWORD": "",
    })
    from app.adapters.lowcode import client_module
    module = client_module()
    try:
        module.LowcodeConfig.from_file(args.config)
    except module.LowcodeError:
        parser.error("独立低代码配置无效；不回显配置内容。")
    from alembic import command
    from alembic.config import Config
    cfg = Config(str(backend / "alembic.ini"))
    cfg.set_main_option("script_location", str(backend / "migrations"))
    command.upgrade(cfg, "head")
    import uvicorn
    print("隔离联调：provider=agentarts / lowcode，simulated=false；仅监听 127.0.0.1。", flush=True)
    uvicorn.run("app.main:app", host="127.0.0.1", port=args.port, access_log=True)


if __name__ == "__main__":
    main()
