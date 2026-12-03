import { Request, Response } from 'express';
import { prisma } from '../config/database';
import { sendSuccess, sendError } from '../utils/response';
import { convertDates } from '../utils/dates';
import { pickWritable } from '../utils/body';
import { param } from '../utils/params';

const LOGBOOK_DATE_FIELDS = ['date'];
const EQUIPMENT_INSPECTION_DATE_FIELDS = ['lastInspection', 'nextInspection'];

export async function getVehicles(req: Request, res: Response): Promise<void> {
  try {
    const isRetired = req.query.isRetired === 'true' ? true : req.query.isRetired === 'false' ? false : undefined;
    const where = isRetired !== undefined ? { isRetired } : {};

    const vehicles = await prisma.vehicle.findMany({
      where,
      include: { inspection: true },
      orderBy: { sortOrder: 'asc' },
    });
    sendSuccess(res, vehicles);
  } catch (err) {
    throw err;
  }
}

export async function createVehicle(req: Request, res: Response): Promise<void> {
  try {
    const vehicle = await prisma.vehicle.create({
      data: pickWritable('Vehicle', req.body) as any,
      include: { inspection: true },
    });
    sendSuccess(res, vehicle, 201);
  } catch (err) {
    throw err;
  }
}

export async function getVehicle(req: Request, res: Response): Promise<void> {
  try {
    const id = parseInt(param(req, 'id'));
    const vehicle = await prisma.vehicle.findUnique({
      where: { id },
      include: {
        inspection: true,
        equipmentInspections: true,
        warehouses: true,
        logbook: { orderBy: { date: 'desc' }, take: 20 },
      },
    });
    if (!vehicle) { sendError(res, 'Fahrzeug nicht gefunden', 404); return; }
    sendSuccess(res, vehicle);
  } catch (err) {
    throw err;
  }
}

export async function updateVehicle(req: Request, res: Response): Promise<void> {
  try {
    const id = parseInt(param(req, 'id'));
    const vehicle = await prisma.vehicle.update({
      where: { id },
      data: pickWritable('Vehicle', req.body),
      include: { inspection: true },
    });
    sendSuccess(res, vehicle);
  } catch (err) {
    throw err;
  }
}

export async function deleteVehicle(req: Request, res: Response): Promise<void> {
  try {
    await prisma.vehicle.delete({ where: { id: parseInt(param(req, 'id')) } });
    sendSuccess(res, { message: 'Fahrzeug gelöscht' });
  } catch (err) {
    throw err;
  }
}

export async function upsertVehicleInspection(req: Request, res: Response): Promise<void> {
  try {
    const vehicleId = parseInt(param(req, 'id'));
    const data: Record<string, unknown> = {};
    const dateFields = ['tuevDate', 'spDate', 'serviceDate'];
    const boolFields = ['notifyTuev', 'notifySp', 'notifyService'];

    for (const f of dateFields) {
      if (f in req.body) {
        data[f] = req.body[f] ? new Date(req.body[f]) : null;
      }
    }
    for (const f of boolFields) {
      if (f in req.body) data[f] = req.body[f];
    }
    if ('notes' in req.body) data.notes = req.body.notes || null;

    const inspection = await prisma.vehicleInspection.upsert({
      where: { vehicleId },
      update: data,
      create: { ...data, vehicleId },
    });
    sendSuccess(res, inspection);
  } catch (err) {
    throw err;
  }
}

export async function getLogbook(req: Request, res: Response): Promise<void> {
  const vehicleId = parseInt(param(req, 'id'));
  const page = Math.max(1, parseInt(req.query.page as string) || 1);
  const limit = 20;

  const [entries, total] = await Promise.all([
    prisma.logbookEntry.findMany({
      where: { vehicleId },
      orderBy: { date: 'desc' },
      skip: (page - 1) * limit,
      take: limit,
    }),
    prisma.logbookEntry.count({ where: { vehicleId } }),
  ]);
  sendSuccess(res, { data: entries, total, page, pages: Math.ceil(total / limit) });
}

const MILEAGE_ERROR = 'km-Stand Ende darf nicht kleiner als km-Stand Start sein';

function mileageInvalid(start: unknown, end: unknown): boolean {
  const s = start != null && start !== '' ? Number(start) : null;
  const e = end != null && end !== '' ? Number(end) : null;
  if (s !== null && (!Number.isFinite(s) || s < 0)) return true;
  if (e !== null && (!Number.isFinite(e) || e < 0)) return true;
  return s !== null && e !== null && e < s;
}

export async function createLogbookEntry(req: Request, res: Response): Promise<void> {
  try {
    const vehicleId = parseInt(param(req, 'id'));
    if (mileageInvalid(req.body.startMileage, req.body.endMileage)) {
      sendError(res, MILEAGE_ERROR, 400);
      return;
    }
    const entry = await prisma.logbookEntry.create({
      data: { ...convertDates(pickWritable('LogbookEntry', req.body, ['vehicleId']), LOGBOOK_DATE_FIELDS), vehicleId } as any,
    });
    sendSuccess(res, entry, 201);
  } catch (err) {
    throw err;
  }
}

export async function updateLogbookEntry(req: Request, res: Response): Promise<void> {
  const vehicleId = parseInt(param(req, 'id'));
  const id = parseInt(param(req, 'entryId'));
  const existing = await prisma.logbookEntry.findFirst({
    where: { id, vehicleId },
    select: { id: true, startMileage: true, endMileage: true },
  });
  if (!existing) { sendError(res, 'Fahrtenbucheintrag nicht gefunden', 404); return; }
  // A partial update is checked against the stored value of the other field
  if (req.body.startMileage != null || req.body.endMileage != null) {
    if (mileageInvalid(req.body.startMileage ?? existing.startMileage, req.body.endMileage ?? existing.endMileage)) {
      sendError(res, MILEAGE_ERROR, 400);
      return;
    }
  }
  const entry = await prisma.logbookEntry.update({
    where: { id },
    data: convertDates(pickWritable('LogbookEntry', req.body, ['vehicleId']), LOGBOOK_DATE_FIELDS) as any,
  });
  sendSuccess(res, entry);
}

export async function getEquipmentInspections(req: Request, res: Response): Promise<void> {
  try {
    const vehicleId = parseInt(param(req, 'id'));
    const inspections = await prisma.equipmentInspection.findMany({
      where: { vehicleId },
      orderBy: { type: 'asc' },
    });
    sendSuccess(res, inspections);
  } catch (err) {
    throw err;
  }
}

export async function createEquipmentInspection(req: Request, res: Response): Promise<void> {
  try {
    const vehicleId = parseInt(param(req, 'id'));
    const inspection = await prisma.equipmentInspection.create({
      data: { ...convertDates(pickWritable('EquipmentInspection', req.body, ['vehicleId']), EQUIPMENT_INSPECTION_DATE_FIELDS), vehicleId } as any,
    });
    sendSuccess(res, inspection, 201);
  } catch (err) {
    throw err;
  }
}

export async function updateEquipmentInspection(req: Request, res: Response): Promise<void> {
  const vehicleId = parseInt(param(req, 'id'));
  const id = parseInt(param(req, 'inspId'));
  const existing = await prisma.equipmentInspection.findFirst({ where: { id, vehicleId }, select: { id: true } });
  if (!existing) { sendError(res, 'Geräteprüfung nicht gefunden', 404); return; }
  const inspection = await prisma.equipmentInspection.update({
    where: { id },
    data: convertDates(pickWritable('EquipmentInspection', req.body, ['vehicleId']), EQUIPMENT_INSPECTION_DATE_FIELDS) as any,
  });
  sendSuccess(res, inspection);
}
