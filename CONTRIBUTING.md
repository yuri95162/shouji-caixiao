# 参与贡献

感谢你愿意帮助改进手机采销系统。请用虚构资料开发和测试，不要提交真实客户、员工、序列号、账单、数据库备份或设备密钥。

## 开发环境

- Node.js 24
- Python 3.13
- Docker Compose v2
- Python 测试依赖见 `requirements-test.txt`

```sh
npm ci
npm run build
python3 -m pip install -r requirements-test.txt
python3 -m playwright install chromium
```

完整集成测试会登录、开单、创建员工并恢复账本。只能对新建的测试实例运行：

```sh
cp .env.example .env.test
# 编辑 .env.test，设置 APP_ORIGIN=http://127.0.0.1:3780、ADMIN_PASSWORD 和 POSTGRES_PASSWORD
docker compose --env-file .env.test up -d --build
WB_TEST=1 WB_ENV=.env.test npm test
docker compose --env-file .env.test down -v
```

测试脚本需要通过 `shutil.which('chromium')` 找到 Chromium。若 Playwright 安装的浏览器目录不在 PATH 中，请将其可执行文件链接为 `chromium` 并加入 PATH。

## 提交方式

1. Fork 仓库并从 `main` 建立短期功能分支。
2. 保持改动聚焦，补充可重复的测试或复现步骤。
3. 在提交前运行相关 Node 测试；涉及服务端或界面流程时运行完整测试套件。
4. PR 描述说明用户影响、配置变化、数据迁移和已知限制。

请不要在公开 Issue 中贴密码、访问令牌、真实 `.env`、未脱敏日志或含个人信息的业务截图。
