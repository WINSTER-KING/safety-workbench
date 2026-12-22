import { useState } from 'react'
import TitleBar from './components/TitleBar'
import SideNav, { type NavKey } from './components/SideNav'
import TodoHome from './pages/TodoHome'
import HazardFilter from './pages/HazardFilter'
import ClosedLoopPpt from './pages/ClosedLoopPpt'
import ReminderCenter from './pages/ReminderCenter'
import Settings from './pages/Settings'

/** 五个模块是固定的，用不着路由库 */
function renderPage(key: NavKey, go: (k: NavKey) => void): React.ReactElement {
  switch (key) {
    case 'todo':
      return <TodoHome onNavigate={go} />
    case 'filter':
      return <HazardFilter onNavigate={go} />
    case 'closedLoop':
      return <ClosedLoopPpt />
    case 'reminder':
      return <ReminderCenter />
    case 'settings':
      return <Settings />
  }
}

export default function App(): React.ReactElement {
  const [nav, setNav] = useState<NavKey>('todo')

  return (
    // p5：整套界面风格挂在 .p5 下（样式在 styles/p5.css）。壳上带一份，
    // 标题栏和左侧导航就一起进这套了；想整体退回原样式，去掉这一个类即可。
    <div className="app-shell p5">
      <TitleBar />
      <div className="app-body">
        <SideNav current={nav} onChange={setNav} />
        <main className="app-main">
          {/* key 让切换模块时内容区回到顶部、组件状态重置 */}
          <div className="app-scroll" key={nav}>
            {renderPage(nav, setNav)}
          </div>
        </main>
      </div>
    </div>
  )
}
