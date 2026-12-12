# NovaLabel 2.0

NovaLabel 是一款基于网页界面与 C# / WebView2 桌面宿主的条码标签设计和打印工具。2.0 源码包含可编辑的网页资源与可直接由 Visual Studio 打开的 Windows 工程；不再依赖仓库内置打包器或便携式 dotnet 编译器。

## 使用 Visual Studio 运行

1. 使用 Windows 上的 Visual Studio 2022 打开 `NovaLabel.csproj`。
2. 安装 **.NET Framework 4.8 Developer Pack**（目标框架）和 NuGet 包恢复所需的网络连接。
3. 选择 `x86` 配置并运行。首次构建会通过 NuGet 还原 `Microsoft.Web.WebView2`。
4. 运行电脑需要安装 **Microsoft Edge WebView2 Runtime**。程序输出目录需要保留 `app.config.json`、`wwwroot/` 和 `icons/`；项目已配置在构建时复制这些文件。

也可以在 Visual Studio 的“生成”菜单中执行“还原 NuGet 程序包”，然后生成或启动项目。网页文件在 `wwwroot/` 下，C# 宿主源码在 `src/` 下，应用窗口和运行设置在 `app.config.json` 中。

## 主要能力

- 可视化设计文本、表格、图形、图片、条码和二维码标签
- 导入 Excel / CSV 数据并批量生成标签
- 标签文件编辑、数据变量、打印预览及 PDF 导出
- C# 桌面宿主提供原生文件对话框、打印/文件能力、WebView2 窗口桥接等功能

## 目录

```text
NovaLabel/
├── NovaLabel.csproj  # Visual Studio Windows 工程
├── app.config.json   # 应用名称、窗口和 WebView2 配置
├── src/              # C# 桌面宿主及 HostBridge 前端桥接源码
├── wwwroot/          # 网页应用与随附前端库
├── icons/            # 图标资源库
└── HOST-API.md       # 桌面宿主 API 说明
```

## 注意

- 此项目面向 Windows x86 桌面应用，不是纯静态网页发布项目。
- `wwwroot` 资源通过 `https://app.local` 虚拟主机提供；请勿直接用 `file://` 打开其中的 `index.html` 来验证桌面集成。
- 当前源代码压缩包没有附带 OCR 的 `weight/` 模型目录；若使用依赖该模型的 OCR 功能，需另行配置模型资源。
