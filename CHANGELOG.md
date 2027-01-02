# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/).

## [v1.4.0] - 未发布

### Changed
- 自 v1.4.0 起，插件显示名称由「Friend Request Handler」改为「My Choice · 社交自主权」。内部标识 `astrbot_plugin_my_choice` 保持不变，已有配置和申请记录无需迁移。
- 「社交管理」界面焕新：Bot 账号切换与主题开关常驻顶栏，概览直接展示 AI 判断理由与重复申请标记，设置改为分区卡片与浮动草稿保存条；详情弹窗在手机上自动变为底部抽屉，深浅色主题跟随 AstrBot 并支持手动切换。
- 统一面板异常提示位置：账号离线等全局状态固定在标题下方状态栏展示，接口请求失败在对应数据面板内原位重试，单条执行失败不再额外插入顶部横幅，直接通过统计卡与列表状态筛选查看。

### Added
- 新增内嵌「社交管理」面板，适配手机、电脑及深浅主题，复用 AstrBot 登录与端口。
- 可按 Bot 查看申请统计、筛选和分页查询申请记录，搜索好友和群聊，从好友详情跳转到申请记录。
- 可在面板中编辑现有插件配置，保存前校验字段并检查配置是否已更新。
- 支持按平台和 Bot 账号独立设置审批、回执、历史保留和列表指令，可从其他账号复制配置或恢复跟随全局默认。
- 面板需要 AstrBot 4.26.0 及以上版本，插件核心功能仍兼容 4.21.0。

## [v1.3.0] - 2026-12-29

### Added
- 按平台与 Bot 保存 SQLite 好友申请记录，支持 QQ 号和 UID 关联、重复事件过滤、过期清理。
- 新增管理员私聊指令 `/申请记录`、`/申请详情` 及英文别名。
- 为提示词与回执增加申请次数和历史变量，默认向模型提供最近 5 条历史记录。

### Changed
- 将最低 AstrBot 版本从 4.0.0 提升到 4.21.0。模型审批使用的接口从 4.5.7 起提供，按指定人设审批还需要 4.21.0 新增的人设查询接口。
- 每次好友申请使用独立模型会话，分开记录审批决定和实际执行状态。
- 陌生人申请通过后，转发回执可通过新增好友的 UID 核对 QQ 号，核实后同步补全历史。

## [v1.2.2] - 2026-11-25

### Fixed
- 修复多 bot 场景下转发回执发错账号的问题：当配置了两个及以上 aiocqhttp 账号时，若 a、b 同时在线、好友申请由 b 收到，转发通知却可能由 a 发出。现在转发通知会自动改由「接收该申请的 bot」发出（`forward_settings.forward_via_receiving_bot`，默认开启）；目标为 webchat 等非 aiocqhttp 会话时保持原行为。
- 同一问题也体现在「审批结果」上：现在调用 `set_friend_add_request` 时会带上接收事件的 `self_id`，避免协议端用一个账号审批另一个账号收到的申请。
- 完善 `user_id` 缺失时的诊断日志：额外打印 `flag`（部分协议端如 SnowLuma 会把陌生人的 UID 放在 `flag` 里，QQ 号解析失败时 `user_id` 为 0），并说明 SnowLuma 下「完全无关联账号」的成因。

## [v1.2.1] - 2026-11-23

### Fixed
- 修复转发通知中申请人 QQ 号显示为空白的问题：`user_id` 现在会按 `raw_message.user_id` → `raw_message.sender.user_id` → `event.message_obj.sender.user_id` → `event.get_sender_id()` 的顺序回退解析，全部无效时显示为 `未知QQ号` 而不是留空。
- 当 `user_id` 缺失或为 `null` / `"None"` / 空串时输出一条 WARNING，并打印 `raw_message` 的字段名，便于对照协议端（NapCat / LLOneBot / Lagrange）日志排查。
- 转发通知模板与 LLM 提示词的变量替换改为单次 `re.sub`，避免验证消息或判定理由里本身含有 `{result}` / `{reason}` 等占位符时被二次替换。

## [v1.2.0] - 2026-11-15

### Added
- 新增管理员指令 `/好友列表`（别名 `friend_list`），以合并转发的方式展示 Bot 当前的好友列表，每条包含 QQ 号与昵称/备注。
- 新增管理员指令 `/群列表`（别名 `group_list`），以合并转发的方式展示 Bot 当前所在的群列表，每条包含群号、群名与人数。
- 新增「好友 / 群列表指令」配置分组：可开关列表指令、限制仅私聊使用、设置单次最多展示条数与每个转发节点的条数。

### Changed
- 列表指令仅对 AstrBot 管理员可用（`PermissionType.ADMIN`），默认为仅私聊使用，避免好友 QQ 号在群聊中泄露。
- 整理 `main.py` 的导入顺序与注释，统一使用 `astrbot.api` 公开接口。

## [v1.1.3] - 2026-11-12

### Fixed
- 依 Deepseek 的仓库代码检查，修复了「不传入人格」的问题，并优化了部分代码。

## [v1.1.2] - 2026-11-08

### Added
- 添加 GitHub Actions 工作流，支持在手动触发或推送版本标签时，自动依文件提取版本号和更新日志并发布 Release。
- 增加并补全了 `CHANGELOG.md` 文件。

## [v1.1.1]

### Changed
- chore: update metadata with platform and astrbot version requirements by @LoreHan64 in #11

## [v1.1.0]

### Added
- 增加了「判定理由」供选定收信对象了解 LLM 的决定思路。
- 可选「处理好友申请的人设」。

### Fixed
- 本次更新修复了不传入人格至 LLM 的问题。

### Removed
- 移除「处理好友申请的判断模型」由于无法确认该功能运作正常与否。

## [v1.0.2]

### Fixed
- 试图修复一些问题。
