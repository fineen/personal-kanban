'use client'

import { useEffect, useState, type FormEvent } from 'react'
import type { Stage, Task, TaskInput } from '../shared/types'
import ConfirmDialog from './ConfirmDialog'
import { CloseIcon } from './icons'

interface TaskDialogProps {
  open: boolean
  task: Task | null
  defaultStageId: number | null
  stages: Stage[]
  onSave(input: TaskInput): Promise<boolean>
  onDelete(task: Task): void
  onClose(): void
}

const inputClass =
  'w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 outline-none transition focus:border-indigo-500 focus:ring-2 focus:ring-indigo-100'

export default function TaskDialog({
  open,
  task,
  defaultStageId,
  stages,
  onSave,
  onDelete,
  onClose,
}: TaskDialogProps) {
  const [title, setTitle] = useState('')
  const [stageId, setStageId] = useState(0)
  const [startDate, setStartDate] = useState('')
  const [dueDate, setDueDate] = useState('')
  const [content, setContent] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const [confirmDelete, setConfirmDelete] = useState(false)

  useEffect(() => {
    if (!open) return
    setTitle(task?.title ?? '')
    setStageId(task?.stageId ?? defaultStageId ?? stages[0]?.id ?? 0)
    setStartDate(task?.startDate ?? '')
    setDueDate(task?.dueDate ?? '')
    setContent(task?.content ?? '')
    setError(null)
    setSaving(false)
    setConfirmDelete(false)
    // 仅在打开或切换目标任务时重置表单，stages 变化不重置用户输入
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, task, defaultStageId])

  useEffect(() => {
    if (!open) return
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !confirmDelete && !saving) onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, confirmDelete, saving, onClose])

  if (!open) return null

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    const trimmed = title.trim()
    if (!trimmed) {
      setError('请填写任务标题')
      return
    }
    if (!stages.some((stage) => stage.id === stageId)) {
      setError('请选择任务阶段')
      return
    }
    setSaving(true)
    setError(null)
    const ok = await onSave({
      stageId,
      title: trimmed,
      content,
      startDate: startDate || null,
      dueDate: dueDate || null,
    })
    setSaving(false)
    if (!ok) setError('保存失败，请重试')
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && !saving) onClose()
      }}
    >
      <form
        onSubmit={submit}
        className="max-h-[90vh] w-full max-w-2xl overflow-y-auto rounded-xl bg-white p-6 shadow-xl"
      >
        <div className="flex items-center justify-between">
          <h2 className="text-base font-semibold text-slate-900">{task ? '编辑任务' : '新建任务'}</h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="关闭"
            className="rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-600"
          >
            <CloseIcon className="h-4 w-4" />
          </button>
        </div>

        <div className="mt-4 space-y-4">
          <label className="block">
            <span className="mb-1.5 block text-sm font-medium text-slate-600">
              标题 <span className="text-rose-500">*</span>
            </span>
            <input
              autoFocus
              value={title}
              onChange={(event) => setTitle(event.target.value)}
              placeholder="输入任务标题"
              className={inputClass}
            />
          </label>

          <label className="block">
            <span className="mb-1.5 block text-sm font-medium text-slate-600">
              阶段 <span className="text-rose-500">*</span>
            </span>
            <select
              value={stageId}
              onChange={(event) => setStageId(Number(event.target.value))}
              className={inputClass}
            >
              {stages.map((stage) => (
                <option key={stage.id} value={stage.id}>
                  {stage.name}
                </option>
              ))}
            </select>
          </label>

          <div className="grid grid-cols-2 gap-4">
            <label className="block">
              <span className="mb-1.5 block text-sm font-medium text-slate-600">开始时间</span>
              <input
                type="date"
                value={startDate}
                onChange={(event) => setStartDate(event.target.value)}
                className={inputClass}
              />
            </label>
            <label className="block">
              <span className="mb-1.5 block text-sm font-medium text-slate-600">截止时间</span>
              <input
                type="date"
                value={dueDate}
                onChange={(event) => setDueDate(event.target.value)}
                className={inputClass}
              />
            </label>
          </div>

          <label className="block">
            <span className="mb-1.5 block text-sm font-medium text-slate-600">内容</span>
            <textarea
              rows={12}
              value={content}
              onChange={(event) => setContent(event.target.value)}
              placeholder="补充任务描述或备注（选填）"
              className={`${inputClass} min-h-[240px] resize-y`}
            />
          </label>
        </div>

        {error && <p className="mt-3 text-sm text-rose-600">{error}</p>}

        <div className="mt-5 flex items-center justify-between">
          <div>
            {task && (
              <button
                type="button"
                onClick={() => setConfirmDelete(true)}
                className="rounded-lg px-3 py-1.5 text-sm text-rose-600 hover:bg-rose-50"
              >
                删除任务
              </button>
            )}
          </div>
          <div className="flex gap-2">
            <button
              type="button"
              onClick={onClose}
              disabled={saving}
              className="rounded-lg px-3 py-1.5 text-sm text-slate-600 hover:bg-slate-100"
            >
              取消
            </button>
            <button
              type="submit"
              disabled={saving}
              className="rounded-lg bg-indigo-600 px-4 py-1.5 text-sm font-medium text-white hover:bg-indigo-500 disabled:opacity-50"
            >
              {saving ? '保存中…' : '保存'}
            </button>
          </div>
        </div>
      </form>

      <ConfirmDialog
        open={confirmDelete && task !== null}
        title="删除任务"
        message={task ? `确定删除任务「${task.title}」吗？` : ''}
        onConfirm={() => {
          if (task) onDelete(task)
          setConfirmDelete(false)
        }}
        onCancel={() => setConfirmDelete(false)}
      />
    </div>
  )
}
