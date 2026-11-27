"""Start the integrated demo using explicitly selected private configs and a persistent DB.

Startup migrates the selected DB but never calls a model. Use a backed-up copy of
an existing workspace for the first upgrade. Keys are never printed or copied.
"""
import argparse
import os
import sys
from pathlib import Path


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--initial-config", required=True, type=Path)
    parser.add_argument("--a0-config", required=True, type=Path)
    parser.add_argument("--database", required=True, type=Path)
    parser.add_argument("--port", type=int, default=8000)
    parser.add_argument("--access-password-file", type=Path,
                        help="Optional private access password for a LAN reverse proxy")
    args = parser.parse_args()
    if not args.initial_config.is_file() or not args.a0_config.is_file():
        parser.error("请提供已有的 A1 与 A0 私密配置文件。")
    backend=Path(__file__).resolve().parents[1]
    sys.path.insert(0,str(backend))
    args.database.parent.mkdir(parents=True,exist_ok=True)
    password = ""
    if args.access_password_file:
        try:
            password = args.access_password_file.read_text(encoding="utf-8-sig").strip()
        except OSError:
            parser.error("无法读取本地访问口令文件。")
        if len(password) < 8:
            parser.error("局域网访问口令至少需要8个字符。")
    os.environ.update({"APP_LOAD_DOTENV":"false","APP_ENV":"development",
        "PLANNER_PROVIDER":"lowcode","LOWCODE_CONFIG_FILE":str(args.initial_config.resolve()),
        "A0_CONFIG_FILE":str(args.a0_config.resolve()),
        "DATABASE_URL":"sqlite:///"+args.database.resolve().as_posix(),"APP_ACCESS_PASSWORD":password})
    from alembic import command
    from alembic.config import Config
    cfg=Config(str(backend/"alembic.ini"))
    cfg.set_main_option("script_location",str(backend/"migrations"))
    command.upgrade(cfg,"head")
    import uvicorn
    print("本地联调：真实模型，数据库持久保存，仅监听127.0.0.1。启动不产生模型请求。",flush=True)
    uvicorn.run("app.main:app",host="127.0.0.1",port=args.port,access_log=False)


if __name__=="__main__":
    main()
