# Changelog

## 未发布

- 仅有 QMS 进行中状态的工单归入未启动。项目总览分行展示设备进度、计划提示和工单信息。

- 项目总览默认展示在制工单，增加按项目数和合同台数切换的履约分类与 QMS 差异清单。计划发布和全数离厂后按工单版本同步开工、完工状态。

## [0.2.0](https://github.com/ajie5419/Fulfillment-Tracker/compare/fulfillment-v0.1.1...fulfillment-v0.2.0) (2026-12-26)


### Features

* **board:** 在项目总览新增未完成任务排行与任务状态分布图表 ([#103](https://github.com/ajie5419/Fulfillment-Tracker/issues/103)) ([1ed00a3](https://github.com/ajie5419/Fulfillment-Tracker/commit/1ed00a3440032742962e1ba052c44828083f001f))
* **board:** 增加项目周报与履约明细 ([#111](https://github.com/ajie5419/Fulfillment-Tracker/issues/111)) ([8ad447b](https://github.com/ajie5419/Fulfillment-Tracker/commit/8ad447b5973654e3b3ab5344d473d1683dfecca1))
* **board:** 增加项目负责人跟进清单 ([#109](https://github.com/ajie5419/Fulfillment-Tracker/issues/109)) ([bd20bce](https://github.com/ajie5419/Fulfillment-Tracker/commit/bd20bce7e767548c46e4b831620b671f424a0116))
* **board:** 增加项目跟进记录、到期提醒与闭环处理 ([#110](https://github.com/ajie5419/Fulfillment-Tracker/issues/110)) ([72423a2](https://github.com/ajie5419/Fulfillment-Tracker/commit/72423a2a248f59137afca08cb9dbcf630302831b))
* **board:** 点击项目排行和任务状态图查看节点明细 ([#108](https://github.com/ajie5419/Fulfillment-Tracker/issues/108)) ([dcb4cc7](https://github.com/ajie5419/Fulfillment-Tracker/commit/dcb4cc77603a3f646a917d8147aa68112705e47a))
* **board:** 突出风险项目并精简跟进清单与项目周报 ([#118](https://github.com/ajie5419/Fulfillment-Tracker/issues/118)) ([f268b21](https://github.com/ajie5419/Fulfillment-Tracker/commit/f268b21937b8467f5b94034b7a2cd8d18e1936ab))
* **board:** 精简跟进备注并接入异常处理 ([#113](https://github.com/ajie5419/Fulfillment-Tracker/issues/113)) ([63f843e](https://github.com/ajie5419/Fulfillment-Tracker/commit/63f843e32c4c95f33c84d5927d71bde26baf8e4c))
* **deploy:** 支持显式 HTTP 入口与 2C2G 镜像拉取精简部署 ([#123](https://github.com/ajie5419/Fulfillment-Tracker/issues/123)) ([6c124f5](https://github.com/ajie5419/Fulfillment-Tracker/commit/6c124f5e94ec1ef5511295189cebeeaf60372959))
* **outsource:** 在外协台账按批次显示检验状态 ([#102](https://github.com/ajie5419/Fulfillment-Tracker/issues/102)) ([e44aee5](https://github.com/ajie5419/Fulfillment-Tracker/commit/e44aee5d3920a9e9c5e12395989a6d4cfe7862f9))
* **plan:** add kickoff auto-complete, draft cleanup, onboarding archive and project dossier ([#132](https://github.com/ajie5419/Fulfillment-Tracker/issues/132)) ([c51fe1e](https://github.com/ajie5419/Fulfillment-Tracker/commit/c51fe1e8dde0874d2a55a5ef76e9b35b78dc2ed8))
* **plan:** link equipment batches across plan, procurement, production and delivery ([#131](https://github.com/ajie5419/Fulfillment-Tracker/issues/131)) ([72f90ba](https://github.com/ajie5419/Fulfillment-Tracker/commit/72f90ba8d15fb31fa980f87049f1a20625e96fc4))
* **plan:** 汇总日期问题并精简项目计划、部门计划和工单详情 ([#119](https://github.com/ajie5419/Fulfillment-Tracker/issues/119)) ([1d464c7](https://github.com/ajie5419/Fulfillment-Tracker/commit/1d464c76369f7cef147f52c6a6afee23db31d6c2))
* **procurement:** track equipment batches, payments and QMS receipts ([#130](https://github.com/ajie5419/Fulfillment-Tracker/issues/130)) ([cfa5631](https://github.com/ajie5419/Fulfillment-Tracker/commit/cfa5631e3110075beb7cbe3a7b2a7a08dbb78c90))
* **production:** 按产品与套号调度工序并跟踪外协返厂 ([#99](https://github.com/ajie5419/Fulfillment-Tracker/issues/99)) ([a05eb46](https://github.com/ajie5419/Fulfillment-Tracker/commit/a05eb46c751efa0b1b3612d786c87b02481333d8))
* **projects:** add project center, plan approval and equipment delivery tracking ([#125](https://github.com/ajie5419/Fulfillment-Tracker/issues/125)) ([21b90e0](https://github.com/ajie5419/Fulfillment-Tracker/commit/21b90e0dc6a7ce1f68f8a452c8bc9439ced831a7))
* **projects:** complete full-lifecycle ledger, coordination loop, kitting linkage, formal reports and cockpit integration ([#126](https://github.com/ajie5419/Fulfillment-Tracker/issues/126)) ([5d5c124](https://github.com/ajie5419/Fulfillment-Tracker/commit/5d5c12496430555a42d65ceedefca4a0d0f9b314))
* **projects:** track work in progress and sync milestones to QMS ([#128](https://github.com/ajie5419/Fulfillment-Tracker/issues/128)) ([ce4f19b](https://github.com/ajie5419/Fulfillment-Tracker/commit/ce4f19beca68e6d5a019d4727fee91bd94500305))
* **ui:** 更新后弹窗并在确认时刷新页面 ([#97](https://github.com/ajie5419/Fulfillment-Tracker/issues/97)) ([75371c3](https://github.com/ajie5419/Fulfillment-Tracker/commit/75371c3e910e33972c5007d5fe0aa62e8d72800b))
* **ui:** 精简技术与采购链路双端界面及次要筛选 ([#120](https://github.com/ajie5419/Fulfillment-Tracker/issues/120)) ([af473a9](https://github.com/ajie5419/Fulfillment-Tracker/commit/af473a9f80b2eb161841859c7a054314658b3e89))
* **ui:** 精简生产、外协、异常处理与项目日历双端界面 ([#121](https://github.com/ajie5419/Fulfillment-Tracker/issues/121)) ([b0b2159](https://github.com/ajie5419/Fulfillment-Tracker/commit/b0b2159d21681ac2636ad71acfdf8b205374ad4c))
* **ui:** 重构付款、设计、齐套、生产与外协表格减挤布局 ([#122](https://github.com/ajie5419/Fulfillment-Tracker/issues/122)) ([b6acfe5](https://github.com/ajie5419/Fulfillment-Tracker/commit/b6acfe574cb2d8a2c566fc5ed6cfe070e2843f71))
* **workbench:** 按职责优化异常入口和待办处理 ([#114](https://github.com/ajie5419/Fulfillment-Tracker/issues/114)) ([dd2fb45](https://github.com/ajie5419/Fulfillment-Tracker/commit/dd2fb45fdad07dca16000abf01ad33c3c8a6839d))
* **workbench:** 精简双端待办，统一采购超期提示并修复手机总览筛选遮挡 ([#116](https://github.com/ajie5419/Fulfillment-Tracker/issues/116)) ([b66f491](https://github.com/ajie5419/Fulfillment-Tracker/commit/b66f491d7f03f9ead3133d511615badaebc004df))
* **workflow:** 校验工序转交权限并补齐异常待办和进货检验复核 ([#115](https://github.com/ajie5419/Fulfillment-Tracker/issues/115)) ([fa76ac4](https://github.com/ajie5419/Fulfillment-Tracker/commit/fa76ac45a84ba8a4e02ff0e54efa7bbeaa70c31c))


### Bug Fixes

* **board:** require fulfillment evidence for work in progress ([#129](https://github.com/ajie5419/Fulfillment-Tracker/issues/129)) ([5739e4a](https://github.com/ajie5419/Fulfillment-Tracker/commit/5739e4a101bbb0d9c84d2a67e6b14f8dcbd3a7ae))
* **deploy:** 甲骨文测试站按来源校验最新一轮同名检查 ([#117](https://github.com/ajie5419/Fulfillment-Tracker/issues/117)) ([65ee07a](https://github.com/ajie5419/Fulfillment-Tracker/commit/65ee07a67a99939173bdb9dbcf24856518017d46))
* **outsource:** 按 QMS 报检自动登记外协返厂 ([#100](https://github.com/ajie5419/Fulfillment-Tracker/issues/100)) ([c7a797b](https://github.com/ajie5419/Fulfillment-Tracker/commit/c7a797b2ee50d5f2a30558ddc33a463d9731db66))
* **plan:** 统一计划风险、预计拖期与节点延误统计 ([#107](https://github.com/ajie5419/Fulfillment-Tracker/issues/107)) ([f776c83](https://github.com/ajie5419/Fulfillment-Tracker/commit/f776c83e3649b1482da60fc451b4598352509e8a))
* **plan:** 统一项目总览、项目计划与工单详情的节点进度统计 ([#104](https://github.com/ajie5419/Fulfillment-Tracker/issues/104)) ([26e3efa](https://github.com/ajie5419/Fulfillment-Tracker/commit/26e3efaa9192f2ca7bea1313e01d314bc5926608))
* **plan:** 统一项目计划、节点明细和预警的未分解判定 ([#105](https://github.com/ajie5419/Fulfillment-Tracker/issues/105)) ([8975713](https://github.com/ajie5419/Fulfillment-Tracker/commit/89757131379657459e1f8d0e474504b6fc8e035e))
* **plan:** 让部门计划已接收未分解卡片精确筛选节点 ([#106](https://github.com/ajie5419/Fulfillment-Tracker/issues/106)) ([4d2dbd4](https://github.com/ajie5419/Fulfillment-Tracker/commit/4d2dbd4750472100f2486aa4a788f5377eb904fc))


### Performance Improvements

* **board:** 缩小项目预测范围并增加试运行验收 ([#112](https://github.com/ajie5419/Fulfillment-Tracker/issues/112)) ([22536fd](https://github.com/ajie5419/Fulfillment-Tracker/commit/22536fdd818770e9f680cc15d4207fc28c24616d))

## [0.1.1](https://github.com/ajie5419/Fulfillment-Tracker/compare/fulfillment-v0.1.0...fulfillment-v0.1.1) (2026-12-03)


### Bug Fixes

* **calendar:** group work orders by contract delivery date ([#95](https://github.com/ajie5419/Fulfillment-Tracker/issues/95)) ([530daed](https://github.com/ajie5419/Fulfillment-Tracker/commit/530daed6337404a4fe69ddef591840bee5120ff4))

## 0.1.0 (2026-12-02)


### Features

* add BRICK preview and improve demo startup diagnostics ([#86](https://github.com/ajie5419/Fulfillment-Tracker/issues/86)) ([14d8de5](https://github.com/ajie5419/Fulfillment-Tracker/commit/14d8de5ee8dab0f638c20dde796c07383a6de42a))
* add isolated single-order sandbox environment ([#80](https://github.com/ajie5419/Fulfillment-Tracker/issues/80)) ([12c49d3](https://github.com/ajie5419/Fulfillment-Tracker/commit/12c49d367bf692bdd1bcbbe76703ca9196ae1925))
* **bom:** 图纸发放时附 BOM 自动建工件，QMS BOM 按图号关联；新增工艺部 ([#34](https://github.com/ajie5419/Fulfillment-Tracker/issues/34)) ([16d2f5e](https://github.com/ajie5419/Fulfillment-Tracker/commit/16d2f5e0f9c43ab14242471b10c302a892df94a9))
* **calendar:** 项目日历按周/月统计计划与实际完成台数 ([#26](https://github.com/ajie5419/Fulfillment-Tracker/issues/26)) ([1fb4623](https://github.com/ajie5419/Fulfillment-Tracker/commit/1fb46234757cad0d13e8209e6c7e951639726dfb))
* **calendar:** 项目日历改为日历/列表两种显示，可切换 ([#28](https://github.com/ajie5419/Fulfillment-Tracker/issues/28)) ([0c768ee](https://github.com/ajie5419/Fulfillment-Tracker/commit/0c768ee67ee1ec712999d8332a7727c92d77104c))
* **drawings:** 术语「出图任务」更名为「设计任务」 ([#25](https://github.com/ajie5419/Fulfillment-Tracker/issues/25)) ([d3d5e6d](https://github.com/ajie5419/Fulfillment-Tracker/commit/d3d5e6d6ef0a44352eff5f7aa1f9c4f9856444b6))
* integrate fulfillment planning and shared business rules ([#83](https://github.com/ajie5419/Fulfillment-Tracker/issues/83)) ([5a945c6](https://github.com/ajie5419/Fulfillment-Tracker/commit/5a945c6b4ae1cfd9ea6c6b910438bbc3f90b9ef5))
* integrate procurement, design and workbench updates into main ([#93](https://github.com/ajie5419/Fulfillment-Tracker/issues/93)) ([825563b](https://github.com/ajie5419/Fulfillment-Tracker/commit/825563b13dbaed389b20661c25e8487834e5d5b3))
* **plan:** 总计划支持前置节点、阶段、子节点、开始日与甘特图 ([#32](https://github.com/ajie5419/Fulfillment-Tracker/issues/32)) ([5054bc6](https://github.com/ajie5419/Fulfillment-Tracker/commit/5054bc6067feaa3339c2649609080206aa91d66e))
* **plan:** 汇总行与影响范围、项目计划大纲分级、新增部门计划页 ([#33](https://github.com/ajie5419/Fulfillment-Tracker/issues/33)) ([940c5c7](https://github.com/ajie5419/Fulfillment-Tracker/commit/940c5c716b437abcda5b7b93b4f8c7ebf4a90db6))
* **plan:** 部门计划二次分解，项目计划单独成菜单页 ([#31](https://github.com/ajie5419/Fulfillment-Tracker/issues/31)) ([c888745](https://github.com/ajie5419/Fulfillment-Tracker/commit/c8887459ce0112ee819f3fdc65e2efd7c9aba17f))
* prepare production deployment and refine shared UI and type safety ([#85](https://github.com/ajie5419/Fulfillment-Tracker/issues/85)) ([26d4784](https://github.com/ajie5419/Fulfillment-Tracker/commit/26d4784dbbb4b54ec28b19f563d7faf17fc2da57))
* **process:** 新增工艺模块——按部件跟踪料单、工艺状态 ([#41](https://github.com/ajie5419/Fulfillment-Tracker/issues/41)) ([c60b724](https://github.com/ajie5419/Fulfillment-Tracker/commit/c60b724e8341dc2ff7c616bce940ca52a8a61324))
* **production:** 全局搜索、留言@人、车间看板、工件时间线和关联记录数 ([#37](https://github.com/ajie5419/Fulfillment-Tracker/issues/37)) ([31b02f9](https://github.com/ajie5419/Fulfillment-Tracker/commit/31b02f976f7c7c74a4b80680976a291abe40a0be))
* **production:** 手机端完工、厂内工序逾期预警 W10、图纸建工件后提醒排工序 ([#35](https://github.com/ajie5419/Fulfillment-Tracker/issues/35)) ([d1f5598](https://github.com/ajie5419/Fulfillment-Tracker/commit/d1f559873b56a424074e6b72d2402031d10b2ceb))
* **production:** 生产管理补全——派工到班组、部分完工/报废、应开工日、随件发料 ([#36](https://github.com/ajie5419/Fulfillment-Tracker/issues/36)) ([f79dac1](https://github.com/ajie5419/Fulfillment-Tracker/commit/f79dac1f834756cd42b8ad449753a4b8f2ec14c6))
* **production:** 生产管理重设计第一批（生产调度 / 工序编排 / 外协 / 手机端生产） ([#38](https://github.com/ajie5419/Fulfillment-Tracker/issues/38)) ([332aba0](https://github.com/ajie5419/Fulfillment-Tracker/commit/332aba0904b2722a6072cb7a78d3df74953cc83d))
* **production:** 生产管理重设计第二批（班组长账号 / 统一"谁负责" / 班组长开工完工） ([#39](https://github.com/ajie5419/Fulfillment-Tracker/issues/39)) ([b4a8022](https://github.com/ajie5419/Fulfillment-Tracker/commit/b4a80229b74e05c77374f9afdf0d49b704aa873e))
* refine workbench and issue workflows with Docker testing ([#87](https://github.com/ajie5419/Fulfillment-Tracker/issues/87)) ([212584c](https://github.com/ajie5419/Fulfillment-Tracker/commit/212584c74a989fca0bc967f5b92949b91d6ef2d1))
* show work order progress in the project overview and plan list ([#88](https://github.com/ajie5419/Fulfillment-Tracker/issues/88)) ([5f115c0](https://github.com/ajie5419/Fulfillment-Tracker/commit/5f115c079f727517e7ea008425b0ee13e6ac53c5))
* standardize API responses and add production observability ([#84](https://github.com/ajie5419/Fulfillment-Tracker/issues/84)) ([2d1034b](https://github.com/ajie5419/Fulfillment-Tracker/commit/2d1034bac4c9e965b51abd875236b7e85ffbba4e))
* **ui:** adopt finalized design system across desktop and mobile ([#24](https://github.com/ajie5419/Fulfillment-Tracker/issues/24)) ([798b93f](https://github.com/ajie5419/Fulfillment-Tracker/commit/798b93fd15b73e9f5b052527e2ea17c2fb973d10))
* **ui:** show the running app version in the lower left ([#94](https://github.com/ajie5419/Fulfillment-Tracker/issues/94)) ([0a6d326](https://github.com/ajie5419/Fulfillment-Tracker/commit/0a6d32662cb765b8e48875ec5a56768e336ab035))
* **ui:** 前端改版第二轮：工作台卡片流、风险页、部门工作台统计卡、手机端卡片化 ([#21](https://github.com/ajie5419/Fulfillment-Tracker/issues/21)) ([fd4adb7](https://github.com/ajie5419/Fulfillment-Tracker/commit/fd4adb71ef50c05921830b97982cb6e12057d0c2))
* **ui:** 左上角换成通联 TOLIAN 公司标志，并加浏览器标签图标 ([#27](https://github.com/ajie5419/Fulfillment-Tracker/issues/27)) ([98e1b68](https://github.com/ajie5419/Fulfillment-Tracker/commit/98e1b687f3c64060a24aa1b7de984eda1d2cf4cc))
* **ui:** 总计划并进工单详情，手机端待办分组共用规则，已完工工单默认隐藏 ([#30](https://github.com/ajie5419/Fulfillment-Tracker/issues/30)) ([56d0584](https://github.com/ajie5419/Fulfillment-Tracker/commit/56d0584669d685cd5ade80e9187e6388b8537147))
* **ui:** 领导总览并入项目总览，去掉工单详情入口页，路线模板挪进设置 ([#29](https://github.com/ajie5419/Fulfillment-Tracker/issues/29)) ([b71236a](https://github.com/ajie5419/Fulfillment-Tracker/commit/b71236a84abb22e1f0db1cf354c391b64431785f))
* **work-order:** 履约新建/修改/取消工单（写入 QMS 工单库） ([#42](https://github.com/ajie5419/Fulfillment-Tracker/issues/42)) ([98bd53b](https://github.com/ajie5419/Fulfillment-Tracker/commit/98bd53b026af4c5957a86023e51b2abd59431f1a))
* 全流程走查30条问题修复＋料单开工前提＋采购计划下发＋发放前置 ([#53](https://github.com/ajie5419/Fulfillment-Tracker/issues/53)) ([084c182](https://github.com/ajie5419/Fulfillment-Tracker/commit/084c182a5d291b6fe0b2bee60e3434063e964d8d))
* 状态监控（在制停滞计算＋W11 停滞预警＋看板监控区） ([#56](https://github.com/ajie5419/Fulfillment-Tracker/issues/56)) ([3f89555](https://github.com/ajie5419/Fulfillment-Tracker/commit/3f895554369e8a0b989a5f921712da6b4132c6ec))
* 项目全景一期（超期口径统一、红色清单按单分组、项目全景页） ([#74](https://github.com/ajie5419/Fulfillment-Tracker/issues/74)) ([e74fe7a](https://github.com/ajie5419/Fulfillment-Tracker/commit/e74fe7a0dfa0007073878757c290319a475f7fb5))
* 项目总览改版（驾驶舱拆分＋工单状态胶囊＋停滞红线计数） ([#58](https://github.com/ajie5419/Fulfillment-Tracker/issues/58)) ([23af19b](https://github.com/ajie5419/Fulfillment-Tracker/commit/23af19bcf89e004e90c574b0379ca993e97ddb5c))
* 项目总览整合全盘统计与双端下钻 ([#79](https://github.com/ajie5419/Fulfillment-Tracker/issues/79)) ([7654bc1](https://github.com/ajie5419/Fulfillment-Tracker/commit/7654bc12b9a6e5a0f2353b985ce434e93e94570f))


### Bug Fixes

* **api:** 请求体解析失败返回 400，集成测试统一接入测试库守卫 ([#67](https://github.com/ajie5419/Fulfillment-Tracker/issues/67)) ([76c8de7](https://github.com/ajie5419/Fulfillment-Tracker/commit/76c8de73d78129105a89ce929b8a281b4a151d08))
* **auth:** revoke sessions for unavailable QMS accounts ([#45](https://github.com/ajie5419/Fulfillment-Tracker/issues/45)) ([bfee3d3](https://github.com/ajie5419/Fulfillment-Tracker/commit/bfee3d30c88ec0cb7d47cb7a6174db71078f79f8))
* **auth:** 无效回调不再清除待完成登录状态 ([#77](https://github.com/ajie5419/Fulfillment-Tracker/issues/77)) ([c3bc1bc](https://github.com/ajie5419/Fulfillment-Tracker/commit/c3bc1bc53140ba170a070123ac60e04d94c80e0f))
* **deploy:** allow production monitoring without SMTP ([#91](https://github.com/ajie5419/Fulfillment-Tracker/issues/91)) ([2d92073](https://github.com/ajie5419/Fulfillment-Tracker/commit/2d92073766576044de8804483814d0f755192222))
* **deploy:** preserve QMS authorization route in production template ([#92](https://github.com/ajie5419/Fulfillment-Tracker/issues/92)) ([f9d1ed5](https://github.com/ajie5419/Fulfillment-Tracker/commit/f9d1ed50bf9c682b474fd1bf0b3b063a576ec559))
* **issues:** include matches beyond the first read batch ([#48](https://github.com/ajie5419/Fulfillment-Tracker/issues/48)) ([bd121c0](https://github.com/ajie5419/Fulfillment-Tracker/commit/bd121c071271fe3d81854c8765839aafc6776026))
* **kitting:** withdraw readiness for rejected parts ([#46](https://github.com/ajie5419/Fulfillment-Tracker/issues/46)) ([292d732](https://github.com/ajie5419/Fulfillment-Tracker/commit/292d732aa4ba3a76e7c698bdc29aa44128894cf8))
* **mobile:** retry failed workbench todos without reloading ([#76](https://github.com/ajie5419/Fulfillment-Tracker/issues/76)) ([54e9cfe](https://github.com/ajie5419/Fulfillment-Tracker/commit/54e9cfed421d342b781d911ed484a914370de6ee))
* **production:** 班组长判断在事务内读可见范围、换班组长事务超时 ([#51](https://github.com/ajie5419/Fulfillment-Tracker/issues/51)) ([9bc5d55](https://github.com/ajie5419/Fulfillment-Tracker/commit/9bc5d553a344dd4c0ca1db91e379944033ef345b))
* **purchases:** share server pagination across lists and options ([#50](https://github.com/ajie5419/Fulfillment-Tracker/issues/50)) ([238d90e](https://github.com/ajie5419/Fulfillment-Tracker/commit/238d90e526d20bf90d1ebc6edd65d7bcf804de5c))
* **sync:** fence writes after lease expiry ([#49](https://github.com/ajie5419/Fulfillment-Tracker/issues/49)) ([c7d59ac](https://github.com/ajie5419/Fulfillment-Tracker/commit/c7d59ac768abef1092548d947cd67249ec7211f3))
* **todos:** enforce ownership and recipient scope on transfers ([#44](https://github.com/ajie5419/Fulfillment-Tracker/issues/44)) ([e131eeb](https://github.com/ajie5419/Fulfillment-Tracker/commit/e131eeb1cc295f93243d017014f2b6228ed8533b))
* **ui:** [P0] 修正图表几何刻度精度并拆分多阶段/阻塞标签语义色 ([#60](https://github.com/ajie5419/Fulfillment-Tracker/issues/60)) ([6b97163](https://github.com/ajie5419/Fulfillment-Tracker/commit/6b97163ad0dac2bc746abb9043401fb94a335a0d))
* **ui:** [P1] 统一页面标题层级、Bento 卡片物理态与业务表格规范 ([#61](https://github.com/ajie5419/Fulfillment-Tracker/issues/61)) ([7124e3c](https://github.com/ajie5419/Fulfillment-Tracker/commit/7124e3c82985ea00d9461fb7fe2399d7f540b6ec))
* **ui:** [P2] 完善无障碍键盘交互、窄屏抽屉侧栏与手机端 /m 首屏体验 ([#62](https://github.com/ajie5419/Fulfillment-Tracker/issues/62)) ([a6e3d24](https://github.com/ajie5419/Fulfillment-Tracker/commit/a6e3d24587dd11206f2689046084bb0484bc53e3))
* **ui:** prevent stale record actions after selection changes ([#47](https://github.com/ajie5419/Fulfillment-Tracker/issues/47)) ([f86e6a3](https://github.com/ajie5419/Fulfillment-Tracker/commit/f86e6a39c834158ba01dfee08448dd4ba49f1bad))
* **ui:** 收窄侧栏底部名片卡避开滚动条并对齐顶栏搜索框与铃铛按钮 ([#66](https://github.com/ajie5419/Fulfillment-Tracker/issues/66)) ([3a353fc](https://github.com/ajie5419/Fulfillment-Tracker/commit/3a353fccb682677103697e444748022b37a2f0ea))
* **work-order:** QMS 404 判断与新建后刷新看板 ([#43](https://github.com/ajie5419/Fulfillment-Tracker/issues/43)) ([b668a9d](https://github.com/ajie5419/Fulfillment-Tracker/commit/b668a9da0b2751dd29078b8345b064c899bfbebc))
* 作废发放单不再吞锁异常、改派负责人按业务部门名匹配 ([#73](https://github.com/ajie5419/Fulfillment-Tracker/issues/73)) ([04d5dcc](https://github.com/ajie5419/Fulfillment-Tracker/commit/04d5dccd7a657199c40d5b47689d1c45a988b4b0))
* 修复弹窗内日期手打保存丢失并统一日期输入 ([#55](https://github.com/ajie5419/Fulfillment-Tracker/issues/55)) ([9aab348](https://github.com/ajie5419/Fulfillment-Tracker/commit/9aab3487726e52726af7a11d44ec8a278b70f7e9))
* 审计 7.2 异常转缺失补诊断日志 ([#82](https://github.com/ajie5419/Fulfillment-Tracker/issues/82)) ([8f52db4](https://github.com/ajie5419/Fulfillment-Tracker/commit/8f52db49e3926394ec61b1947d8de0b301f822ea))
* 计划日期严格次日 FS 预测与发布冲突拦截 ([#81](https://github.com/ajie5419/Fulfillment-Tracker/issues/81)) ([54c752c](https://github.com/ajie5419/Fulfillment-Tracker/commit/54c752c58243ff6eac847eb337c34a120e3a85e0))
* 采购计划全部转入后再下发不产生死待办 ([#54](https://github.com/ajie5419/Fulfillment-Tracker/issues/54)) ([857e102](https://github.com/ajie5419/Fulfillment-Tracker/commit/857e1020f04dfd942680e2dd3243a2828fd16ab4))
