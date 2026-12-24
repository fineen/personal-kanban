# 新建项目名称查重实施计划

> 使用 superpowers:executing-plans 按步骤执行。

设计见 [新建项目名称查重](2026-12-21-duplicate-project-names-design.md)。

## 任务 1 新建项目时检查同名记录

涉及 `tests/db.test.ts` 和 `electron/db.ts`。项目创建仍通过 `KanbanDb.createProject(name: string): Project`，业务错误由现有 IPC 和 toast 显示。

- [x] 在变更前用独立 Electron 数据目录，打开「新建项目」并先后提交「项目 A」和带首尾空白的同名输入，检查提示和保存的记录。
- [x] 在 `tests/db.test.ts` 的项目测试组加入以下用例，然后执行 `npm test -- tests/db.test.ts`，确认它因同名输入未被拒绝而失败。

```ts
  it('拒绝同名项目并保留现有记录', () => {
    const existing = db.createProject('项目 A')

    expect(() => db.createProject('  项目 A  ')).toThrowError(new DbError('项目名称已存在'))
    expect(db.listProjects()).toEqual([existing])

    const distinct = db.createProject('项目 a')
    expect(distinct).toMatchObject({ name: '项目 a', position: 1 })
    expect(db.listProjects()).toEqual([existing, distinct])
  })
```

- [x] 在 `electron/db.ts` 的 `createProject` 中，进入已有事务后，在查询下一个位置前添加以下代码。

```ts
        const existing = db.prepare('SELECT 1 FROM projects WHERE name = ? LIMIT 1').get(name)
        if (existing) throw new DbError('项目名称已存在')
```

- [x] 重跑 `npm test -- tests/db.test.ts`，16 项通过。`npm test` 的 23 项测试、`npx tsc --noEmit` 和 `git diff --check` 通过。已运行 `npm run build`，默认 Turbopack 因本地端口绑定权限失败。`npm run build:next -- --webpack` 和 `npm run build:electron` 通过。
- [x] 在构建后的 Electron 界面重复提交同名项目，确认显示「项目名称已存在」，同名项目仍只有一条记录。再提交「项目 B」，确认出现创建成功提示，SQLite 中可查到两个不同的项目。用原版生成的数据库重复验证，已有的两条同名记录均保留。
- [x] 将 `tests/db.test.ts`、`electron/db.ts` 和本计划纳入修复提交。
