# NovaLabel 2.0

NovaLabel 是一个用于设计、批量生成和打印条码标签的 Windows 桌面应用。界面由本地网页程序提供，C# WinForms 宿主通过 Microsoft Edge WebView2 加载界面，并提供文件、窗口和系统能力。

本仓库是**可编辑源码工程**：包含网页程序、C# 宿主、WebView2 前端桥接、应用配置和图标资源。工程已不再携带原来的便携式打包器或随附 .NET 编译器。应用版本配置为 **2.0.0.0**。

## 功能概览

- **标签编辑**：文本、段落、表格、图片、图标、条码/二维码及常用图形；支持对齐、组合、图层调整、翻转、旋转、撤销/重做和画布缩放。
- **图标库**：随仓库提供图标分类和素材索引，可按名称、拼音或分类检索（具体搜索能力以应用界面为准）。
- **数据批量生成**：导入 Excel（`.xlsx`）或 CSV，选择工作表和字段；使用数据绑定、变量、序列号、日期和时间等内容生成多张标签。
- **打印与导出**：打印预览、纸张与标签排版、打印范围等选项，以及 PDF 导出。
- **桌面集成**：WebView2 宿主提供原生文件对话框、文件读写与拖放、窗口操作和 HostBridge API。接口说明见 [`HOST-API.md`](HOST-API.md)。

> 功能可用性取决于应用版本、WebView2 Runtime 和资源配置。仓库中的 `weight/` 目前只有目录说明，没有 OCR 模型和运行时二进制，因此 OCR 功能尚不能完整运行；需另行准备并放入所需资源。

## 运行要求

- Windows 10/11 x64 系统可运行 x64 或 x86 构建；32 位 Windows 仅支持 x86 构建。
- Microsoft Edge **WebView2 Evergreen Runtime**。这是运行时依赖，不会随源码工程一同安装；多数 Windows 电脑已预装，可从微软官方 WebView2 页面获取 Evergreen Runtime。
- 若从源码构建：Visual Studio 2022（安装“.NET 桌面开发”工作负载）、**.NET Framework 4.8 Developer Pack** 和 NuGet 包恢复所需的网络连接。

## 从源码运行（Visual Studio）

1. 克隆仓库或下载源码 ZIP，并完整解压。
2. 在 Windows 上使用 Visual Studio 2022 打开根目录的 `NovaLabel.csproj`。
3. 在解决方案资源管理器中还原 NuGet 程序包，或在“生成”菜单中执行“还原 NuGet 程序包”。项目会还原 `Microsoft.Web.WebView2`。
4. 在 Visual Studio 配置管理器中选择 `x86` 或 `x64` 平台，再选择 `Release` 或 `Debug` 并启动项目。工程默认平台为 x86；首次还原需要网络连接。
5. 运行时应确保 WebView2 Runtime 已安装。项目会将 `app.config.json`、`wwwroot/` 和 `icons/` 复制到输出目录，**不要只复制 EXE 单文件**；运行目录中的这些资源须保持原有相对路径。

网页使用 WebView2 虚拟主机 `https://app.local` 加载。直接双击 `wwwroot/index.html` 或以 `file://` 打开，不等同于运行桌面应用，也无法验证 HostBridge、原生文件对话框等桌面功能。

## 命令行构建

在已安装 Visual Studio 2022 和 .NET Framework 4.8 Developer Pack 的 Windows 开发者命令提示符中：

```powershell
msbuild NovaLabel.csproj /restore /m /p:Configuration=Release /p:Platform=AnyCPU /p:PlatformTarget=x86
```

分别构建 32 位和 64 位版本：

```powershell
msbuild NovaLabel.csproj /restore /m /p:Configuration=Release /p:Platform=x86 /p:PlatformTarget=x86
msbuild NovaLabel.csproj /restore /m /p:Configuration=Release /p:Platform=x64 /p:PlatformTarget=x64
```

也可使用 Visual Studio Developer PowerShell 执行命令。构建输出通常位于 `bin/Release/net48/`（具体目录可能随平台和 MSBuild 设置变化）。运行时分发时，复制对应架构的**完整输出目录**，保留 EXE、WebView2 原生加载器、`app.config.json`、`wwwroot/`、`icons/` 和可选 `weight/`。x86 与 x64 的原生 DLL 不可互换。

### 可编辑配置

根目录的 `app.config.json` 控制应用名称、窗口大小、虚拟主机名称、开发工具开关、WebView2 启动参数、更新检查 URL 及其他桌面设置。修改配置后重新启动应用即可读取；涉及项目编译或资源布局的更改仍需重新构建。

- 网页界面和前端逻辑：`wwwroot/`
- C# 桌面宿主：`src/`
- 可在输出目录旁访问的图标素材：`icons/`
- HostBridge 接口文档：`HOST-API.md`

`externalDirs` 配置指定宿主从应用输出目录加载的外部资源文件夹。修改它时，请同时确保对应目录已随程序部署。`weight/` 目前只有资源布局说明，没有 OCR 模型和运行时二进制。

## GitHub Actions 自动构建

仓库包含 `.github/workflows/windows-build.yml`：

- 推送到任意分支、向 `main` 提交 Pull Request 或手动触发都会运行 Windows 构建。
- 在 `windows-latest` 上使用 Visual Studio MSBuild 还原 NuGet，并行构建 **x86 与 x64** 两种 Release 版本；每种架构都会上传完整运行目录作为独立 Actions artifact。
- 推送符合 `v*` 格式的版本标签时，工作流会下载两种构建产物、分别打包，并创建附有 x86 和 x64 ZIP 的 GitHub Release。

发布新版本示例（在已经合并的版本提交上创建标签）：

```bash
git tag v2.0.0
git push origin v2.0.0
```

标签推送会启动 GitHub Actions；请在仓库 **Actions** 页面查看构建日志和产物，在 **Releases** 页面查看自动创建的发布包。自动发布需要仓库允许 Actions 创建 Releases（`contents: write` 权限）。

> GitHub Actions 只是自动化构建与打包，不会自动安装 WebView2 Runtime，也不会自动包含未提交到仓库的 OCR `weight/` 模型。

## 故障排除

- **提示找不到目标框架**：在 Visual Studio Installer 中安装“.NET 桌面开发”工作负载和 .NET Framework 4.8 Developer Pack。
- **NuGet 还原失败**：检查网络和 NuGet 源后重试“还原 NuGet 程序包”。
- **启动时提示 WebView2 Runtime 缺失**：安装 Microsoft Edge WebView2 Evergreen Runtime，然后重新启动应用。
- **页面空白或资源 404**：确认完整保留 `app.config.json`、`wwwroot/` 和 `icons/`，不要只复制可执行文件；不要更改相对目录结构。
- **HostBridge 不可用**：确认是从 C# 桌面程序启动，而不是直接从浏览器打开网页文件。
- **OCR 提示找不到字典/模型**：源码没有包含 `weight/`；按 OCR 实现所需的目录结构准备对应模型后再部署。

## 目录结构

```text
NovaLabel/
├── .github/workflows/windows-build.yml  # Windows CI / Release 自动构建
├── NovaLabel.csproj                     # Visual Studio C# 工程
├── app.config.json                      # 应用运行设置
├── src/                                 # C# 宿主与 HostBridge
├── wwwroot/                             # 网页应用及随附静态依赖
├── icons/                               # 图标库
├── weight/                              # OCR 模型及运行时文件（需额外提供）
├── HOST-API.md                          # HostBridge API 文档
└── README.md
```
