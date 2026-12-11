from typing import List, Optional
from sqlalchemy import func, inspect, text
from sqlalchemy.orm import Session
from app.models.emergency import Emergency
from app.schemas.emergency import EmergencyCreate, EmergencyStatusUpdate, EmergencySummaryResponse

_patient_email_column_checked = False


def _ensure_patient_email_column(db: Session) -> None:
    """Safely add patient_email column on pre-existing SQLite/PostgreSQL databases."""
    global _patient_email_column_checked
    if _patient_email_column_checked:
        return
    try:
        bind = db.get_bind()
        cols = [c["name"] for c in inspect(bind).get_columns("emergencies")]
        if "patient_email" not in cols:
            db.execute(text("ALTER TABLE emergencies ADD COLUMN patient_email VARCHAR(150)"))
            db.commit()
        _patient_email_column_checked = True
    except Exception:
        try:
            db.rollback()
        except Exception:
            pass
        _patient_email_column_checked = True


DEFAULT_EMERGENCY_SEEDS = [
    {
        "case_id": "EMG001",
        "emergency_type": "Road Accident",
        "location": "Mangaluru",
        "hospital_name": "City Hospital",
        "priority": "Critical",
        "status": "In Progress",
    },
    {
        "case_id": "EMG002",
        "emergency_type": "Cardiac Emergency",
        "location": "Bantwal",
        "hospital_name": "General Hospital",
        "priority": "Critical",
        "status": "Ambulance Sent",
    },
    {
        "case_id": "EMG003",
        "emergency_type": "Medical Emergency",
        "location": "Udupi",
        "hospital_name": "District Hospital",
        "priority": "Medium",
        "status": "Resolved",
    },
    {
        "case_id": "EMG004",
        "emergency_type": "Accident",
        "location": "Surathkal",
        "hospital_name": "City Hospital",
        "priority": "High",
        "status": "In Progress",
    },
]


def get_all_emergencies(db: Session, patient_email: Optional[str] = None) -> List[Emergency]:
    """Retrieve emergency coordination cases (all for Admin, or filtered by patient_email)."""
    _ensure_patient_email_column(db)
    total_count = db.query(Emergency).count()
    if total_count == 0:
        seed_default_emergencies(db)

    query = db.query(Emergency)
    if patient_email and patient_email.strip():
        normalized = patient_email.strip().lower()
        query = query.filter(func.lower(Emergency.patient_email) == normalized)

    return query.order_by(Emergency.id.asc()).all()


def get_emergency_by_case_id(db: Session, case_id: str) -> Optional[Emergency]:
    """Find case by unique case ID."""
    _ensure_patient_email_column(db)
    return db.query(Emergency).filter(Emergency.case_id == case_id).first()


def create_emergency_case(db: Session, case_in: EmergencyCreate) -> Emergency:
    """Create a new emergency case."""
    _ensure_patient_email_column(db)
    case_id = case_in.case_id
    if not case_id or not case_id.strip():
        # Auto-generate case ID e.g. EMG005
        count = db.query(Emergency).count()
        next_num = count + 1
        case_id = f"EMG{next_num:03d}"
        while get_emergency_by_case_id(db, case_id):
            next_num += 1
            case_id = f"EMG{next_num:03d}"

    normalized_email = case_in.patient_email.strip().lower() if case_in.patient_email and case_in.patient_email.strip() else None

    emergency = Emergency(
        case_id=case_id,
        patient_email=normalized_email,
        emergency_type=case_in.emergency_type.strip(),
        location=case_in.location.strip(),
        hospital_name=case_in.hospital_name.strip(),
        priority=case_in.priority.strip() if case_in.priority else "Critical",
        status=case_in.status.strip() if case_in.status else "In Progress",
    )
    db.add(emergency)
    db.commit()
    db.refresh(emergency)
    return emergency


def update_emergency_status(db: Session, case_id: str, status_in: EmergencyStatusUpdate) -> Optional[Emergency]:
    """Update case status and/or priority."""
    case = get_emergency_by_case_id(db, case_id)
    if not case:
        return None

    case.status = status_in.status
    if status_in.priority:
        case.priority = status_in.priority

    db.commit()
    db.refresh(case)
    return case


def get_emergency_summary(db: Session) -> EmergencySummaryResponse:
    """Compute active, dispatched, and resolved counts for overview cards."""
    emergencies = get_all_emergencies(db)

    total = len(emergencies)
    active = sum(1 for e in emergencies if e.status.lower() in ["in progress", "active"])
    dispatched = sum(1 for e in emergencies if "ambulance" in e.status.lower() or "sent" in e.status.lower() or "dispatched" in e.status.lower())
    resolved = sum(1 for e in emergencies if e.status.lower() in ["resolved", "completed", "closed"])

    return EmergencySummaryResponse(
        total_emergencies=total,
        active_emergencies=active,
        ambulances_dispatched=dispatched,
        resolved_cases=resolved,
        is_demo_data=True,
    )


def seed_default_emergencies(db: Session) -> None:
    """Seed synthetic demonstration emergencies."""
    if db.query(Emergency).count() == 0:
        for seed_data in DEFAULT_EMERGENCY_SEEDS:
            case = Emergency(**seed_data)
            db.add(case)
        db.commit()

