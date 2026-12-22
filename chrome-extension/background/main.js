import { KEEPALIVE_MINUTES } from './config.js'
import { isPaused, startControl } from './control.js'
import { forgetTab, watchDebugger } from './debugger.js'
import { watchDemoTab } from './demo.js'
import { connect, startHost } from './host.js'
import { watchOpenedTabs } from './tabs.js'
import { runTool } from './tools.js'

watchDebugger()
watchOpenedTabs()
watchDemoTab()
startControl()
chrome.tabs.onRemoved.addListener(forgetTab)
chrome.alarms.create('keepalive', { periodInMinutes: KEEPALIVE_MINUTES })
chrome.alarms.onAlarm.addListener(connect)
chrome.runtime.onStartup.addListener(connect)
chrome.runtime.onInstalled.addListener(connect)
startHost({ runTool, isPaused })
