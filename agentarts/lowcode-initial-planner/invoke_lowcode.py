"""Offline by default. --live --confirm-billable-call enables ONE request."""
import argparse
import json
import sys
from pathlib import Path

from lowcode_client import (LowcodeConfig, LowcodeError, LowcodeInitialPlanner,
                            build_payload, parse_page_output, strict_json)
from probe_deepseek import probe_models


ROOT = Path(__file__).resolve().parent
PRIVATE_CONFIG = ROOT / ".private" / "lowcode.config.json"
DEEPSEEK_CONFIG = ROOT / ".private" / "deepseek-model-check.json"


def main(argv=None):
    parser = argparse.ArgumentParser(description="独立低代码初始规划调用器；默认离线，不调用云端。")
    parser.add_argument("--case", choices=("normal", "infeasible", "clarification"), default="normal")
    parser.add_argument("--input", type=Path, help="内部context对象，或仅包含context的样例文件")
    parser.add_argument("--config", type=Path, default=PRIVATE_CONFIG)
    actions = parser.add_mutually_exclusive_group()
    actions.add_argument("--init-config", action="store_true", help="创建独立空配置，不覆盖已有文件")
    actions.add_argument("--init-deepseek-config", action="store_true", help="初始化独立DeepSeek模型诊断空配置")
    actions.add_argument("--check-deepseek-models", action="store_true", help="仅GET官网/models，不发送生成请求")
    actions.add_argument("--replay", type=Path, help="离线解析结束节点JSON输出文件")
    actions.add_argument("--live", action="store_true", help="发起一次真实请求，可能收费")
    parser.add_argument("--confirm-billable-call", action="store_true")
    args = parser.parse_args(argv)
    try:
        if args.confirm_billable_call and not args.live:
            raise LowcodeError("费用确认参数必须与--live一起使用。")
        if args.init_deepseek_config:
            DEEPSEEK_CONFIG.parent.mkdir(exist_ok=True)
            try:
                with DEEPSEEK_CONFIG.open("x", encoding="utf-8") as file:
                    file.write('{"api_key": ""}\n')
            except FileExistsError:
                print("独立DeepSeek诊断配置已存在，保持原样。")
                return 0
            print("已创建 .private/deepseek-model-check.json，由用户填写本次DeepSeek Key。")
            return 0
        if args.check_deepseek_models:
            result = probe_models(DEEPSEEK_CONFIG)
            print(json.dumps(result, ensure_ascii=False, indent=2))
            return 0 if result["http_status"] == 200 else 2
        if args.init_config:
            # Fixed ignored local path; never initialize secrets at a CLI-selected public path.
            PRIVATE_CONFIG.parent.mkdir(exist_ok=True)
            try:
                with PRIVATE_CONFIG.open("x", encoding="utf-8") as file:
                    file.write((ROOT / "lowcode.config.example.json").read_text(encoding="utf-8"))
            except FileExistsError:
                print("独立私密配置已存在，保持原样。")
                return 0
            print("已创建 .private/lowcode.config.json，地址和密钥留空；请由用户在本机填写。")
            return 0
        # Check intent before accessing any configuration or making a request.
        if args.live and not args.confirm_billable_call:
            raise LowcodeError("真实调用需同时指定--live --confirm-billable-call；本次未发送请求。")
        path = args.input or ROOT / "examples" / (args.case + ".input.json")
        supplied = strict_json(path.read_text(encoding="utf-8-sig"))
        context = supplied["context"] if isinstance(supplied, dict) and set(supplied) == {"context"} else supplied
        payload = build_payload(context)
        if args.replay:
            envelope = strict_json(args.replay.read_text(encoding="utf-8-sig"))
            result = parse_page_output(envelope, context)
            print(json.dumps({"mode": "offline_replay", "candidate": result}, ensure_ascii=False, indent=2))
        elif args.live:
            config = LowcodeConfig.from_file(args.config)
            candidate = LowcodeInitialPlanner(config).generate_initial_plan(context)
            # No raw SSE, reasoning, headers, key, or configuration dump.
            print(json.dumps({"mode": "live", "api_verification": "this_call_succeeded",
                              "candidate": candidate}, ensure_ascii=False, indent=2))
        else:
            print(json.dumps({"mode": "offline_preview", "network_requests": 0,
                              "request_body": strict_json(payload)}, ensure_ascii=False, indent=2))
        return 0
    except LowcodeError as exc:
        print("验证未通过：" + str(exc))
        return 2
    except OSError:
        print("无法读取输入或写入配置；本次未输出配置内容。")
        return 2


if __name__ == "__main__":
    sys.stdout.reconfigure(encoding="utf-8")
    sys.stderr.reconfigure(encoding="utf-8")
    raise SystemExit(main())
