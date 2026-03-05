# API Reference

## Base URL

```
http://localhost:2099
```

## Endpoints

### Health Check

**GET** `/health`

**Response**:
```json
{
  "status": "ok",
  "version": "2.0.0",
  "pendingTasks": 0,
  "processingTasks": 0,
  "totalTasks": 0
}
```

### Create Task

**POST** `/tasks`

**Request**:
```json
{
  "type": "code",
  "payload": {
    "description": "Task description",
    "useGui": true
  },
  "workdir": "/path/to/workspace",
  "timeout": 300
}
```

**Response**:
```json
{
  "success": true,
  "taskId": "task-xxx",
  "status": "processing"
}
```

### Get Task Status

**GET** `/tasks/:taskId`

**Response**:
```json
{
  "id": "task-xxx",
  "status": "completed",
  "result": "...",
  "duration": 11339
}
```

## GUI Mode

Enable with `useGui: true` to bypass CLI quota limits.

See [GUI Mode Guide](CURSOR_GUI_MODE_GUIDE.md) for details.
