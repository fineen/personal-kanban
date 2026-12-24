import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { DbError, openDatabase, type KanbanDb } from '../electron/db'

let db: KanbanDb

beforeEach(() => {
  db = openDatabase(':memory:')
})

afterEach(() => {
  db.close()
})

describe('项目', () => {
  it('创建、列出并重命名项目', () => {
    const a = db.createProject('  项目 A  ')
    const b = db.createProject('项目 B')
    expect(a).toMatchObject({ name: '项目 A', position: 0 })
    expect(b.position).toBe(1)
    db.renameProject(a.id, '项目 A2')
    expect(db.listProjects().map((p) => p.name)).toEqual(['项目 A2', '项目 B'])
  })

  it('拒绝空项目名', () => {
    expect(() => db.createProject('   ')).toThrowError(DbError)
    expect(() => db.createProject('   ')).toThrowError('项目名称不能为空')
  })

  it('拒绝同名项目并保留现有记录', () => {
    const existing = db.createProject('项目 A')

    expect(() => db.createProject('  项目 A  ')).toThrowError(new DbError('项目名称已存在'))
    expect(db.listProjects()).toEqual([existing])

    const distinct = db.createProject('项目 a')
    expect(distinct).toMatchObject({ name: '项目 a', position: 1 })
    expect(db.listProjects()).toEqual([existing, distinct])
  })

  it('删除项目时一并删除阶段与任务', () => {
    const project = db.createProject('项目')
    const stage = db.createStage(project.id, '规划中')
    db.createTask({ stageId: stage.id, title: '任务 1' })
    db.removeProject(project.id)
    expect(db.listProjects()).toEqual([])
    expect(db.listStages(project.id)).toEqual([])
    expect(db.listTasks(project.id)).toEqual([])
  })
})

describe('阶段', () => {
  it('按顺序创建、重命名与重排阶段', () => {
    const project = db.createProject('项目')
    const s1 = db.createStage(project.id, '规划中')
    const s2 = db.createStage(project.id, '执行中')
    const s3 = db.createStage(project.id, '审查中')
    expect([s1.position, s2.position, s3.position]).toEqual([0, 1, 2])
    db.renameStage(s2.id, '开发中')
    const reordered = db.reorderStages(project.id, [s3.id, s1.id, s2.id])
    expect(reordered.map((s) => s.name)).toEqual(['审查中', '规划中', '开发中'])
    expect(reordered.map((s) => s.position)).toEqual([0, 1, 2])
  })

  it('拒绝无效的阶段顺序', () => {
    const project = db.createProject('项目')
    const other = db.createProject('其它')
    const s1 = db.createStage(project.id, 'A')
    const s2 = db.createStage(project.id, 'B')
    const foreign = db.createStage(other.id, 'X')
    expect(() => db.reorderStages(project.id, [s1.id, foreign.id])).toThrowError('阶段顺序无效')
    expect(() => db.reorderStages(project.id, [s1.id])).toThrowError('阶段顺序无效')
    expect(() => db.reorderStages(project.id, [s1.id, s1.id])).toThrowError('阶段顺序无效')
    expect(db.listStages(project.id).map((s) => s.id)).toEqual([s1.id, s2.id])
  })

  it('有任务的阶段不能删除，空阶段删除后重排', () => {
    const project = db.createProject('项目')
    const s1 = db.createStage(project.id, 'A')
    const s2 = db.createStage(project.id, 'B')
    const s3 = db.createStage(project.id, 'C')
    const task = db.createTask({ stageId: s2.id, title: '任务' })
    expect(() => db.removeStage(s2.id)).toThrowError('该阶段下还有 1 个任务，无法删除')
    expect(db.listStages(project.id)).toHaveLength(3)
    db.removeTask(task.id)
    db.removeStage(s2.id)
    expect(db.listStages(project.id).map((s) => s.name)).toEqual(['A', 'C'])
    expect(db.listStages(project.id).map((s) => s.position)).toEqual([0, 1])
  })
})

describe('任务', () => {
  it('创建任务时归入指定阶段并追加到末尾', () => {
    const project = db.createProject('项目')
    const stage = db.createStage(project.id, '规划中')
    const t1 = db.createTask({
      stageId: stage.id,
      title: ' 任务一 ',
      content: '内容',
      startDate: '2026-12-01',
      dueDate: '2026-12-10',
    })
    const t2 = db.createTask({ stageId: stage.id, title: '任务二' })
    expect(t1).toMatchObject({
      stageId: stage.id,
      title: '任务一',
      content: '内容',
      startDate: '2026-12-01',
      dueDate: '2026-12-10',
      position: 0,
    })
    expect(t2).toMatchObject({ content: '', startDate: null, dueDate: null, position: 1 })
  })

  it('校验必填字段与日期格式', () => {
    const project = db.createProject('项目')
    const stage = db.createStage(project.id, '阶段')
    expect(() => db.createTask({ stageId: stage.id, title: '   ' })).toThrowError('任务标题不能为空')
    expect(() => db.createTask({ stageId: 9999, title: '任务' })).toThrowError('阶段不存在')
    expect(() => db.createTask({ stageId: stage.id, title: '任务', startDate: '2026-13-01' })).toThrowError(
      '开始时间格式不正确',
    )
    expect(() => db.createTask({ stageId: stage.id, title: '任务', dueDate: '2026/12/01' })).toThrowError(
      '截止时间格式不正确',
    )
  })

  it('编辑任务可修改全部字段与阶段，跨阶段后追加到末尾', () => {
    const project = db.createProject('项目')
    const s1 = db.createStage(project.id, 'A')
    const s2 = db.createStage(project.id, 'B')
    const a = db.createTask({ stageId: s1.id, title: 'A 任务' })
    const b = db.createTask({ stageId: s1.id, title: 'B 任务' })
    const c = db.createTask({ stageId: s2.id, title: 'C 任务' })
    const updated = db.updateTask(b.id, {
      stageId: s2.id,
      title: 'B2',
      content: '说明',
      startDate: null,
      dueDate: '2026-12-31',
    })
    expect(updated).toMatchObject({ stageId: s2.id, title: 'B2', content: '说明', dueDate: '2026-12-31', position: 1 })
    expect(db.listTasks(project.id).filter((t) => t.stageId === s1.id)).toEqual([a])
    expect(db.listTasks(project.id).filter((t) => t.stageId === s2.id).map((t) => t.id)).toEqual([c.id, b.id])
  })

  it('拖拽移动任务：同列重排与跨列移动后位置连续', () => {
    const project = db.createProject('项目')
    const s1 = db.createStage(project.id, 'A')
    const s2 = db.createStage(project.id, 'B')
    const t1 = db.createTask({ stageId: s1.id, title: '1' })
    db.createTask({ stageId: s1.id, title: '2' })
    const t3 = db.createTask({ stageId: s1.id, title: '3' })
    // 同列：把 1 移到末尾（索引 2）
    db.moveTask(t1.id, s1.id, 2)
    expect(
      db
        .listTasks(project.id)
        .filter((t) => t.stageId === s1.id)
        .map((t) => [t.title, t.position]),
    ).toEqual([
      ['2', 0],
      ['3', 1],
      ['1', 2],
    ])
    // 跨列：把 3 移到 B 列索引 0
    db.moveTask(t3.id, s2.id, 0)
    expect(
      db
        .listTasks(project.id)
        .filter((t) => t.stageId === s1.id)
        .map((t) => [t.title, t.position]),
    ).toEqual([
      ['2', 0],
      ['1', 1],
    ])
    expect(
      db
        .listTasks(project.id)
        .filter((t) => t.stageId === s2.id)
        .map((t) => [t.title, t.position]),
    ).toEqual([['3', 0]])
    // 越界索引会被收敛到末尾
    const t4 = db.createTask({ stageId: s2.id, title: '4' })
    const moved = db.moveTask(t4.id, s2.id, 99)
    expect(moved.position).toBe(1)
  })

  it('删除任务后同阶段位置重新连续', () => {
    const project = db.createProject('项目')
    const stage = db.createStage(project.id, 'A')
    const t1 = db.createTask({ stageId: stage.id, title: '1' })
    const t2 = db.createTask({ stageId: stage.id, title: '2' })
    const t3 = db.createTask({ stageId: stage.id, title: '3' })
    db.removeTask(t1.id)
    expect(db.listTasks(project.id).map((t) => [t.id, t.position])).toEqual([
      [t2.id, 0],
      [t3.id, 1],
    ])
  })
})

describe('持久化', () => {
  it('重新打开数据库文件后数据仍在', () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'kanban-test-'))
    const file = path.join(dir, 'test.db')
    const first = openDatabase(file)
    const project = first.createProject('持久化项目')
    first.createStage(project.id, '阶段')
    first.close()
    const second = openDatabase(file)
    expect(second.listProjects().map((p) => p.name)).toEqual(['持久化项目'])
    expect(second.listStages(project.id).map((s) => s.name)).toEqual(['阶段'])
    second.close()
    rmSync(dir, { recursive: true, force: true })
  })
})

describe('边界与约束', () => {
  it('删除项目后其余项目 position 连续，且项目下阶段被级联清理', () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'kanban-test-'))
    const file = path.join(dir, 'cascade.db')
    const fileDb = openDatabase(file)
    const a = fileDb.createProject('A')
    const b = fileDb.createProject('B')
    const c = fileDb.createProject('C')
    const stageA = fileDb.createStage(a.id, 'A 阶段')
    fileDb.createTask({ stageId: stageA.id, title: '任务' })
    fileDb.createStage(b.id, 'B 阶段')
    fileDb.removeProject(a.id)
    expect(fileDb.listProjects().map((p) => [p.name, p.position])).toEqual([
      ['B', 0],
      ['C', 1],
    ])
    expect(fileDb.createProject('D').position).toBe(2)
    fileDb.close()

    const raw = new DatabaseSync(file)
    const stageCount = raw.prepare('SELECT COUNT(*) AS count FROM stages').get() as unknown as { count: number }
    const taskCount = raw.prepare('SELECT COUNT(*) AS count FROM tasks').get() as unknown as { count: number }
    raw.close()
    expect(stageCount.count).toBe(1)
    expect(taskCount.count).toBe(0)
    rmSync(dir, { recursive: true, force: true })
  })

  it('拒绝跨项目移动任务或修改到其他项目的阶段', () => {
    const p1 = db.createProject('项目一')
    const p2 = db.createProject('项目二')
    const s1 = db.createStage(p1.id, 'A')
    const s2 = db.createStage(p2.id, 'B')
    const movedTask = db.createTask({ stageId: s1.id, title: '任务' })
    expect(() => db.updateTask(movedTask.id, { stageId: s2.id, title: '任务' })).toThrowError(
      '不能移动到其他项目的阶段',
    )
    expect(() => db.moveTask(movedTask.id, s2.id, 0)).toThrowError('不能移动到其他项目的阶段')
    expect(db.listTasks(p1.id).map((t) => t.stageId)).toEqual([s1.id])
  })

  it('同列向前移动、同阶段编辑保持顺序与无效 id 校验', () => {
    const project = db.createProject('项目')
    const stage = db.createStage(project.id, 'A')
    const t1 = db.createTask({ stageId: stage.id, title: '1' })
    db.createTask({ stageId: stage.id, title: '2' })
    const t3 = db.createTask({ stageId: stage.id, title: '3' })
    db.moveTask(t3.id, stage.id, 0)
    expect(db.listTasks(project.id).map((t) => t.title)).toEqual(['3', '1', '2'])
    db.updateTask(t1.id, { stageId: stage.id, title: '1-改' })
    expect(db.listTasks(project.id).map((t) => [t.title, t.position])).toEqual([
      ['3', 0],
      ['1-改', 1],
      ['2', 2],
    ])
    expect(() => db.renameProject(999, 'x')).toThrowError('项目不存在')
    expect(() => db.removeStage(999)).toThrowError('阶段不存在')
    expect(() => db.removeTask(999)).toThrowError('任务不存在')
  })
})
