import { DatabaseSync } from 'node:sqlite'
import type { Project, Stage, Task, TaskInput } from '../shared/types'

export class DbError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'DbError'
  }
}

interface ProjectRow {
  id: number
  name: string
  position: number
  created_at: string
}

interface StageRow {
  id: number
  project_id: number
  name: string
  position: number
}

interface TaskRow {
  id: number
  stage_id: number
  title: string
  content: string
  start_date: string | null
  due_date: string | null
  position: number
  created_at: string
  updated_at: string
}

const SCHEMA = `
CREATE TABLE IF NOT EXISTS projects (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  position INTEGER NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS stages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  position INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS tasks (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  stage_id INTEGER NOT NULL REFERENCES stages(id) ON DELETE RESTRICT,
  title TEXT NOT NULL,
  content TEXT NOT NULL DEFAULT '',
  start_date TEXT,
  due_date TEXT,
  position INTEGER NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_stages_project ON stages(project_id, position);
CREATE INDEX IF NOT EXISTS idx_tasks_stage ON tasks(stage_id, position);
`

export interface KanbanDb {
  close(): void
  listProjects(): Project[]
  createProject(name: string): Project
  renameProject(id: number, name: string): Project
  removeProject(id: number): void
  listStages(projectId: number): Stage[]
  createStage(projectId: number, name: string): Stage
  renameStage(id: number, name: string): Stage
  reorderStages(projectId: number, orderedIds: number[]): Stage[]
  removeStage(id: number): void
  listTasks(projectId: number): Task[]
  createTask(input: TaskInput): Task
  updateTask(id: number, input: TaskInput): Task
  moveTask(id: number, toStageId: number, toIndex: number): Task
  removeTask(id: number): void
}

function toProject(row: ProjectRow): Project {
  return { id: row.id, name: row.name, position: row.position, createdAt: row.created_at }
}

function toStage(row: StageRow): Stage {
  return { id: row.id, projectId: row.project_id, name: row.name, position: row.position }
}

function toTask(row: TaskRow): Task {
  return {
    id: row.id,
    stageId: row.stage_id,
    title: row.title,
    content: row.content,
    startDate: row.start_date,
    dueDate: row.due_date,
    position: row.position,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  }
}

function cleanName(value: unknown, label: string): string {
  const name = typeof value === 'string' ? value.trim() : ''
  if (!name) throw new DbError(`${label}不能为空`)
  return name
}

function cleanTitle(value: unknown): string {
  const title = typeof value === 'string' ? value.trim() : ''
  if (!title) throw new DbError('任务标题不能为空')
  return title
}

function cleanContent(value: unknown): string {
  return typeof value === 'string' ? value : ''
}

function cleanDate(value: unknown, label: string): string | null {
  if (value == null || value === '') return null
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    throw new DbError(`${label}格式不正确`)
  }
  const [year, month, day] = value.split('-').map(Number)
  const date = new Date(Date.UTC(year, month - 1, day))
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) {
    throw new DbError(`${label}格式不正确`)
  }
  return value
}

function cleanId(value: unknown): number {
  if (typeof value !== 'number' || !Number.isInteger(value) || value <= 0) {
    throw new DbError('参数无效')
  }
  return value
}

export function openDatabase(filename: string): KanbanDb {
  const db = new DatabaseSync(filename)
  db.exec('PRAGMA foreign_keys = ON;')
  db.exec('PRAGMA journal_mode = WAL;')
  db.exec(SCHEMA)

  const tx = <T>(fn: () => T): T => {
    db.exec('BEGIN')
    try {
      const result = fn()
      db.exec('COMMIT')
      return result
    } catch (error) {
      db.exec('ROLLBACK')
      throw error
    }
  }

  const getProjectRow = (id: number): ProjectRow => {
    const row = db.prepare('SELECT * FROM projects WHERE id = ?').get(id) as unknown as ProjectRow | undefined
    if (!row) throw new DbError('项目不存在')
    return row
  }

  const getStageRow = (id: number): StageRow => {
    const row = db.prepare('SELECT * FROM stages WHERE id = ?').get(id) as unknown as StageRow | undefined
    if (!row) throw new DbError('阶段不存在')
    return row
  }

  const getTaskRow = (id: number): TaskRow => {
    const row = db.prepare('SELECT * FROM tasks WHERE id = ?').get(id) as unknown as TaskRow | undefined
    if (!row) throw new DbError('任务不存在')
    return row
  }

  const renumberStages = (projectId: number): void => {
    const rows = db
      .prepare('SELECT id FROM stages WHERE project_id = ? ORDER BY position ASC, id ASC')
      .all(projectId) as unknown as { id: number }[]
    const update = db.prepare('UPDATE stages SET position = ? WHERE id = ?')
    rows.forEach((row, index) => update.run(index, row.id))
  }

  const renumberProjects = (): void => {
    const rows = db
      .prepare('SELECT id FROM projects ORDER BY position ASC, id ASC')
      .all() as unknown as { id: number }[]
    const update = db.prepare('UPDATE projects SET position = ? WHERE id = ?')
    rows.forEach((row, index) => update.run(index, row.id))
  }

  const renumberTasks = (stageId: number): void => {
    const rows = db
      .prepare('SELECT id FROM tasks WHERE stage_id = ? ORDER BY position ASC, id ASC')
      .all(stageId) as unknown as { id: number }[]
    const update = db.prepare('UPDATE tasks SET position = ? WHERE id = ?')
    rows.forEach((row, index) => update.run(index, row.id))
  }

  const listStages = (rawProjectId: number): Stage[] => {
    const projectId = cleanId(rawProjectId)
    const rows = db
      .prepare('SELECT * FROM stages WHERE project_id = ? ORDER BY position ASC, id ASC')
      .all(projectId) as unknown as StageRow[]
    return rows.map(toStage)
  }

  return {
    close() {
      db.close()
    },

    listProjects() {
      const rows = db
        .prepare('SELECT * FROM projects ORDER BY position ASC, id ASC')
        .all() as unknown as ProjectRow[]
      return rows.map(toProject)
    },

    createProject(rawName) {
      const name = cleanName(rawName, '项目名称')
      return tx(() => {
        const existing = db.prepare('SELECT 1 FROM projects WHERE name = ? LIMIT 1').get(name)
        if (existing) throw new DbError('项目名称已存在')

        const next = db
          .prepare('SELECT COALESCE(MAX(position), -1) + 1 AS next FROM projects')
          .get() as unknown as { next: number }
        const info = db.prepare('INSERT INTO projects (name, position) VALUES (?, ?)').run(name, next.next)
        return toProject(getProjectRow(Number(info.lastInsertRowid)))
      })
    },

    renameProject(rawId, rawName) {
      const id = cleanId(rawId)
      const name = cleanName(rawName, '项目名称')
      getProjectRow(id)
      db.prepare('UPDATE projects SET name = ? WHERE id = ?').run(name, id)
      return toProject(getProjectRow(id))
    },

    removeProject(rawId) {
      const id = cleanId(rawId)
      getProjectRow(id)
      tx(() => {
        db.prepare('DELETE FROM tasks WHERE stage_id IN (SELECT id FROM stages WHERE project_id = ?)').run(id)
        db.prepare('DELETE FROM projects WHERE id = ?').run(id)
        renumberProjects()
      })
    },

    listStages,

    createStage(rawProjectId, rawName) {
      const projectId = cleanId(rawProjectId)
      const name = cleanName(rawName, '阶段名称')
      getProjectRow(projectId)
      return tx(() => {
        const next = db
          .prepare('SELECT COALESCE(MAX(position), -1) + 1 AS next FROM stages WHERE project_id = ?')
          .get(projectId) as unknown as { next: number }
        const info = db
          .prepare('INSERT INTO stages (project_id, name, position) VALUES (?, ?, ?)')
          .run(projectId, name, next.next)
        return toStage(getStageRow(Number(info.lastInsertRowid)))
      })
    },

    renameStage(rawId, rawName) {
      const id = cleanId(rawId)
      const name = cleanName(rawName, '阶段名称')
      getStageRow(id)
      db.prepare('UPDATE stages SET name = ? WHERE id = ?').run(name, id)
      return toStage(getStageRow(id))
    },

    reorderStages(rawProjectId, orderedIds) {
      const projectId = cleanId(rawProjectId)
      getProjectRow(projectId)
      if (!Array.isArray(orderedIds)) throw new DbError('阶段顺序无效')
      const ids = orderedIds.map(cleanId)
      tx(() => {
        const existing = db
          .prepare('SELECT id FROM stages WHERE project_id = ?')
          .all(projectId) as unknown as { id: number }[]
        const existingIds = new Set(existing.map((row) => row.id))
        const uniqueIds = new Set(ids)
        if (
          ids.length !== existing.length ||
          uniqueIds.size !== ids.length ||
          ids.some((id) => !existingIds.has(id))
        ) {
          throw new DbError('阶段顺序无效')
        }
        const update = db.prepare('UPDATE stages SET position = ? WHERE id = ?')
        ids.forEach((id, index) => update.run(index, id))
      })
      return listStages(projectId)
    },

    removeStage(rawId) {
      const id = cleanId(rawId)
      const stage = getStageRow(id)
      tx(() => {
        const count = db.prepare('SELECT COUNT(*) AS count FROM tasks WHERE stage_id = ?').get(id) as unknown as {
          count: number
        }
        if (count.count > 0) throw new DbError(`该阶段下还有 ${count.count} 个任务，无法删除`)
        db.prepare('DELETE FROM stages WHERE id = ?').run(id)
        renumberStages(stage.project_id)
      })
    },

    listTasks(rawProjectId) {
      const projectId = cleanId(rawProjectId)
      const rows = db
        .prepare(
          `SELECT t.* FROM tasks t
           JOIN stages s ON s.id = t.stage_id
           WHERE s.project_id = ?
           ORDER BY s.position ASC, t.position ASC, t.id ASC`,
        )
        .all(projectId) as unknown as TaskRow[]
      return rows.map(toTask)
    },

    createTask(rawInput) {
      if (!rawInput || typeof rawInput !== 'object') throw new DbError('参数无效')
      const stageId = cleanId(rawInput.stageId)
      const title = cleanTitle(rawInput.title)
      const content = cleanContent(rawInput.content)
      const startDate = cleanDate(rawInput.startDate, '开始时间')
      const dueDate = cleanDate(rawInput.dueDate, '截止时间')
      getStageRow(stageId)
      return tx(() => {
        const next = db
          .prepare('SELECT COALESCE(MAX(position), -1) + 1 AS next FROM tasks WHERE stage_id = ?')
          .get(stageId) as unknown as { next: number }
        const info = db
          .prepare(
            `INSERT INTO tasks (stage_id, title, content, start_date, due_date, position)
             VALUES (?, ?, ?, ?, ?, ?)`,
          )
          .run(stageId, title, content, startDate, dueDate, next.next)
        return toTask(getTaskRow(Number(info.lastInsertRowid)))
      })
    },

    updateTask(rawId, rawInput) {
      const id = cleanId(rawId)
      if (!rawInput || typeof rawInput !== 'object') throw new DbError('参数无效')
      const stageId = cleanId(rawInput.stageId)
      const title = cleanTitle(rawInput.title)
      const content = cleanContent(rawInput.content)
      const startDate = cleanDate(rawInput.startDate, '开始时间')
      const dueDate = cleanDate(rawInput.dueDate, '截止时间')
      return tx(() => {
        const existing = getTaskRow(id)
        const existingStage = getStageRow(existing.stage_id)
        const targetStage = getStageRow(stageId)
        if (existingStage.project_id !== targetStage.project_id) {
          throw new DbError('不能移动到其他项目的阶段')
        }
        db.prepare(
          `UPDATE tasks
           SET stage_id = ?, title = ?, content = ?, start_date = ?, due_date = ?, updated_at = datetime('now')
           WHERE id = ?`,
        ).run(stageId, title, content, startDate, dueDate, id)
        if (existing.stage_id !== stageId) {
          const next = db
            .prepare('SELECT COALESCE(MAX(position), -1) + 1 AS next FROM tasks WHERE stage_id = ?')
            .get(stageId) as unknown as { next: number }
          db.prepare('UPDATE tasks SET position = ? WHERE id = ?').run(next.next, id)
          renumberTasks(existing.stage_id)
          renumberTasks(stageId)
        }
        return toTask(getTaskRow(id))
      })
    },

    moveTask(rawId, rawToStageId, rawToIndex) {
      const id = cleanId(rawId)
      const toStageId = cleanId(rawToStageId)
      if (typeof rawToIndex !== 'number' || !Number.isInteger(rawToIndex)) throw new DbError('参数无效')
      return tx(() => {
        const existing = getTaskRow(id)
        const fromStage = getStageRow(existing.stage_id)
        const toStage = getStageRow(toStageId)
        if (fromStage.project_id !== toStage.project_id) {
          throw new DbError('不能移动到其他项目的阶段')
        }
        const siblings = db
          .prepare('SELECT id FROM tasks WHERE stage_id = ? AND id != ? ORDER BY position ASC, id ASC')
          .all(toStageId, id) as unknown as { id: number }[]
        const index = Math.max(0, Math.min(rawToIndex, siblings.length))
        const orderedIds = siblings.map((row) => row.id)
        orderedIds.splice(index, 0, id)
        const update = db.prepare(
          `UPDATE tasks SET stage_id = ?, position = ?, updated_at = datetime('now') WHERE id = ?`,
        )
        orderedIds.forEach((taskId, position) => update.run(toStageId, position, taskId))
        if (existing.stage_id !== toStageId) renumberTasks(existing.stage_id)
        return toTask(getTaskRow(id))
      })
    },

    removeTask(rawId) {
      const id = cleanId(rawId)
      const task = getTaskRow(id)
      tx(() => {
        db.prepare('DELETE FROM tasks WHERE id = ?').run(id)
        renumberTasks(task.stage_id)
      })
    },
  }
}
