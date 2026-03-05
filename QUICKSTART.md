# Quick Start Guide

## Prerequisites

- Node.js 18+ installed
- Cursor CLI installed (`agent` command available)
- Cursor account (free or paid)

## Installation

```bash
# Clone the repository
git clone https://github.com/YOUR_USERNAME/openclaw-cursor-gui.git
cd openclaw-cursor-gui

# Install dependencies
npm install

# Start the scheduler
npm run dev
```

The scheduler will start on `http://localhost:2099`

## Your First Task

### 1. Create a Simple Task

```bash
curl -X POST http://localhost:2099/tasks \
  -H "Content-Type: application/json" \
  -d '{
    "type": "code",
    "payload": {
      "description": "Create a hello world function in TypeScript"
    }
  }'
```

**Response**:
```json
{
  "success": true,
  "taskId": "task-xxx",
  "status": "processing"
}
```

### 2. Check Task Status

```bash
curl http://localhost:2099/tasks/task-xxx
```

### 3. Use GUI Mode (When CLI Quota Exhausted)

```bash
curl -X POST http://localhost:2099/tasks \
  -H "Content-Type: application/json" \
  -d '{
    "type": "code",
    "payload": {
      "description": "Create a React component with TypeScript",
      "useGui": true
    },
    "timeout": 600
  }'
```

## Common Use Cases

### Multi-File Task

```bash
curl -X POST http://localhost:2099/tasks \
  -H "Content-Type: application/json" \
  -d '{
    "type": "code",
    "payload": {
      "description": "Create a REST API with Express",
      "useGui": true,
      "files": [
        "src/server.ts",
        "src/routes/users.ts",
        "src/middleware/auth.ts"
      ]
    },
    "workdir": "/path/to/project",
    "timeout": 600
  }'
```

### Code Review

```bash
curl -X POST http://localhost:2099/tasks \
  -H "Content-Type: application/json" \
  -d '{
    "type": "code",
    "payload": {
      "description": "Review this code for security issues and suggest improvements",
      "files": ["src/auth.ts"]
    }
  }'
```

## Troubleshooting

### "Resource Exhausted" Error

This means your CLI quota is exhausted. Switch to GUI mode:

```json
{
  "payload": {
    "useGui": true
  }
}
```

### Scheduler Not Starting

Check if port 2099 is already in use:

```bash
lsof -i :2099
```

Change port in environment:

```bash
CURSOR_SCHEDULER_PORT=3000 npm run dev
```

### Task Takes Too Long

GUI mode tasks take 60-120 seconds. Increase timeout:

```json
{
  "timeout": 600
}
```

## Next Steps

- Read the [Full Documentation](docs/CURSOR_GUI_MODE_GUIDE.md)
- Check the [API Reference](docs/API.md)
- See [Implementation Report](docs/OPENCLAW_IMPROVEMENT_COMPLETION_REPORT.md)

## Tips

1. **Start with CLI mode** for simple tasks
2. **Use GUI mode** when quota exhausted or for complex tasks
3. **Set appropriate timeouts** (300s simple, 600s complex)
4. **Monitor task status** instead of rapid polling
5. **Split large tasks** into smaller pieces

---

**Need Help?** Open an issue on GitHub or check the documentation.
