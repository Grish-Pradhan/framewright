/**
 * Project vault routes — an authenticated server-side backup of the editor's
 * IndexedDB projects.  The browser copy is never deleted by these endpoints.
 */

import { Router } from "express";
import { z } from "zod";
import { requireAuth } from "../middleware/auth";
import { deleteProject, getProject, listProjects, upsertProject } from "../services/projects";

export const projectsRouter = Router();
projectsRouter.use(requireAuth);

const upsertSchema = z.object({
  id: z.string().min(1).max(100),
  projectName: z.string().max(200),
  projectData: z.unknown(),
});

/** `GET /api/projects` — list backed-up projects. */
projectsRouter.get("/", (req, res, next) => {
  try {
    res.json({ projects: listProjects(req.user!.id) });
  } catch (error) {
    next(error);
  }
});

/** `POST /api/projects` — create or replace a project backup. */
projectsRouter.post("/", (req, res, next) => {
  try {
    const parsed = upsertSchema.safeParse(req.body);
    if (!parsed.success) throw parsed.error;
    const record = upsertProject({
      userId: req.user!.id,
      id: parsed.data.id,
      projectName: parsed.data.projectName,
      projectData: parsed.data.projectData,
      ip: req.clientIp,
    });
    res.status(201).json({ project: record });
  } catch (error) {
    next(error);
  }
});

/** `GET /api/projects/:id` — fetch one project with its data. */
projectsRouter.get("/:id", (req, res, next) => {
  try {
    res.json(getProject(req.user!.id, req.params.id));
  } catch (error) {
    next(error);
  }
});

/** `DELETE /api/projects/:id` — remove a backup (browser copy untouched). */
projectsRouter.delete("/:id", (req, res, next) => {
  try {
    deleteProject(req.user!.id, req.params.id);
    res.json({ ok: true });
  } catch (error) {
    next(error);
  }
});
