# 第三方组件与授权

应用使用以下直接依赖。版本由 `package-lock.json` 锁定。

| 组件 | 用途 | 授权 |
| --- | --- | --- |
| `@zxing/library` 0.21.3 | 条码与二维码识别 | npm 元数据标为 MIT；包内 `LICENSE` 文件含 Apache-2.0 条款，构建产物原样保留该文件 |
| `express` | Node.js HTTP 服务 | MIT |
| `express-rate-limit` | 登录请求限流 | MIT |
| `lucide-static` 0.468.0 | Lucide 图标 | ISC |
| `pg` | PostgreSQL 客户端 | MIT |

前端构建会将 `lucide-static` 与 `@zxing/library` 安装包中的许可证文本嵌入生成的 HTML。Docker 镜像也包含 npm 运行时依赖目录。再分发构建产物或 Docker 镜像时，请保留相应许可证与版权声明。

每个依赖的精确许可证文本随其 npm 包安装在 `node_modules` 中；依赖版本、来源和完整性摘要见 `package-lock.json`。
