import { call } from './ipc';
import type { AppSettings, PortableStatus } from './types';

export const getSettings = () => call<AppSettings>('get_settings');

export const setSettings = (settings: AppSettings) => call<void>('set_settings', { settings });

/** 系统已安装字体家族（去重排序）；失败时返回空数组，前端仍有默认/系统/自定义三项 */
export const listSystemFonts = () => call<string[]>('list_system_fonts');

/** 便携模式运行时状态（功能清单#26）：当前模式 + 实际数据目录 + 可切换性 */
export const getPortableStatus = () => call<PortableStatus>('get_portable_status');

/** 在系统文件管理器中打开数据目录（应用内部目录，无需授权白名单） */
export const revealDataDir = () => call<void>('reveal_data_dir');
