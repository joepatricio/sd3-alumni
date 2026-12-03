import json
import os
import random
import datetime
import sys
import shutil
import uuid
from nanoid import generate

# Phase 1: Structural Foundation & Reference Tables

DEGREE = [
    {"degreeName": "Mechanical Engineering", "degreeAbbr": "BSME"},
    {"degreeName": "Civil Engineering", "degreeAbbr": "BSCE"},
    {"degreeName": "Industrial Engineering", "degreeAbbr": "BSIE"},
    {"degreeName": "Electrical Engineering", "degreeAbbr": "BSEE"},
    {"degreeName": "Electronics and Communications Engineering", "degreeAbbr": "BSECE"},
    {"degreeName": "Computer Engineering", "degreeAbbr": "BSCpE"}
]
for base in DEGREE:
    base["id"] = generate(size=10)

CONNECTION_STATUS = [
    {"connectionName": "Requesting"},
    {"connectionName": "Requested"},
    {"connectionName": "Accepted"},
    {"connectionName": "Blocking"},
    {"connectionName": "Blocked"}
]
for base in CONNECTION_STATUS:
    base["id"] = generate(size=10)

CONTENT_STATUS = [
    {"statusName": "Pending"},
    {"statusName": "Flagged"},
    {"statusName": "Approved"},
    {"statusName": "Rejected"},
    {"statusName": "Archived"}
]
for base in CONTENT_STATUS:
    base["id"] = generate(size=10)

EVENT_STATUS = [
    {"statusName": "Pending"},
    {"statusName": "Approved"},
    {"statusName": "Rejected"},
    {"statusName": "Concluded"},
    {"statusName": "Archived"},
    {"statusName": "Cancelled"}
]
for base in EVENT_STATUS:
    base["id"] = generate(size=10)

USER_STATUS = [
    {"statusName": "Pending"},
    {"statusName": "Regular"},
    {"statusName": "Official"},
    {"statusName": "Suspended"},
    {"statusName": "Banned"},
    {"statusName": "Deactivated"}
]
for base in USER_STATUS:
    base["id"] = generate(size=10)

DONATION_STATUS = [
    {"statusName": "Processing"},
    {"statusName": "Pending"},
    {"statusName": "Completed"},
    {"statusName": "Failed"}
]
for base in DONATION_STATUS:
    base["id"] = generate(size=10)

EVENT_CATEGORY = [
    {"eventCategoryName": "Reunion"},
    {"eventCategoryName": "Workshop"},
    {"eventCategoryName": "Conference"},
    {"eventCategoryName": "Networking"},
    {"eventCategoryName": "Sports"},
    {"eventCategoryName": "Virtual"}
]
for base in EVENT_CATEGORY:
    base["id"] = generate(size=10)

BULLETIN_CATEGORY = [
    {"bulletinCategoryName": "Announcements"},
    {"bulletinCategoryName": "Careers"},
    {"bulletinCategoryName": "Success Stories"},
    {"bulletinCategoryName": "Donations"},
    {"bulletinCategoryName": "Others"}
]
for base in BULLETIN_CATEGORY:
    base["id"] = generate(size=10)

PROFILE_STATUS = [
    {"statusName": "Private"},
    {"statusName": "Connections Only"},
    {"statusName": "Public"}
]
for base in PROFILE_STATUS:
    base["id"] = generate(size=10)

ACCOMPLISHMENT_STATUS = [
    {"statusName": "Review"},
    {"statusName": "Verified"},
    {"statusName": "Dubious"},
    {"statusName": "Rejected"},
    {"statusName": "Archived"}
]
for base in ACCOMPLISHMENT_STATUS:
    base["id"] = generate(size=10)

ACCOMPLISHMENT_CATEGORY = [
    {"categoryName": "Board / Licensure Exam"},
    {"categoryName": "Postgraduate Studies"},
    {"categoryName": "Research Grant"},
    {"categoryName": "Speaking Immersion"},
    {"categoryName": "Award / Honor"},
    {"categoryName": "Other"}
]
for base in ACCOMPLISHMENT_CATEGORY:
    base["id"] = generate(size=10)

ACHIEVEMENTS = [
    {"achievementCategory": 1, "achievementTier": 1, "achievementTitle": "1-Year Club", "achievementDescription": "Has been a member for 1 year.", "achievementIcon": "Star"},
    {"achievementCategory": 1, "achievementTier": 2, "achievementTitle": "3-Year Club", "achievementDescription": "Has been a member for 3 years.", "achievementIcon": "Sparkle"},
    {"achievementCategory": 1, "achievementTier": 3, "achievementTitle": "Prestige Alumni", "achievementDescription": "Has been a member for 10+ years.", "achievementIcon": "Sparkles"},
    {"achievementCategory": 2, "achievementTier": 1, "achievementTitle": "Philanthropist", "achievementDescription": "Donated to the alumni association. Thank you!", "achievementIcon": "Heart"},
    {"achievementCategory": 3, "achievementTier": 1, "achievementTitle": "Event Enthusiast I", "achievementDescription": "Attended 1 events.", "achievementIcon": "Calendar1"},    
    {"achievementCategory": 3, "achievementTier": 2, "achievementTitle": "Event Enthusiast II", "achievementDescription": "Attended 5 events.", "achievementIcon": "Calendar"},
    {"achievementCategory": 3, "achievementTier": 3, "achievementTitle": "Event Enthusiast III", "achievementDescription": "Attended 15 events.", "achievementIcon": "CalendarHeart"},
    {"achievementCategory": 4, "achievementTier": 1, "achievementTitle": "Conversation Starter I", "achievementDescription": "Created 1 bulletin.", "achievementIcon": "Newspaper"},
    {"achievementCategory": 4, "achievementTier": 2, "achievementTitle": "Conversation Starter II", "achievementDescription": "Created 5 bulletins.", "achievementIcon": "Landmark"},
    {"achievementCategory": 5, "achievementTier": 1, "achievementTitle": "Contributor I", "achievementDescription": "Written 10 comments.", "achievementIcon": "MessageSquare"},
    {"achievementCategory": 5, "achievementTier": 2, "achievementTitle": "Contributor II", "achievementDescription": "Written 50 comments.", "achievementIcon": "MessageCircle"},
    {"achievementCategory": 10000, "achievementTier": 1, "achievementTitle": "READS Alumni", "achievementDescription": "Part of the Recoletos Educational Assistance for Deserving Students.", "achievementIcon": "BookOpen"},
    {"achievementCategory": 10001, "achievementTier": 1, "achievementTitle": "Verified", "achievementDescription": "User has been verified.", "achievementIcon": "Gear"},
    {"achievementCategory": 10002, "achievementTier": 1, "achievementTitle": "Hall of Fame", "achievementDescription": "Featured in the SEA Alumni Association Hall of Fame.", "achievementIcon": "Trophy"}
]
for base in ACHIEVEMENTS:
    base["id"] = generate(size=10)

# ----------------- PHASE 2: Core User Data Generation -----------------

NUM_USERS = 50

FILIPINO_FIRST_NAMES = [
    "Juan", "Maria", "Jose", "Angela", "Mark", "Carla", "Paolo", "Andrea",
    "Miguel", "Sofia", "Daniel", "Rica", "John", "Anne", "Chris", "Bea"
]

FILIPINO_LAST_NAMES = [
    "Santos", "Reyes", "Cruz", "Garcia", "Torres", "Flores",
    "Mendoza", "Castro", "Ramos", "Aquino", "Bautista"
]

COMPANIES = ["Tech Solutions Inc.", "Innovatech", "Global Systems", "Scam Inc.", "Freelance", "Acme Corp"]

NOW = datetime.datetime.now()

def to_dt(val):
    if isinstance(val, datetime.datetime):
        return val
    if isinstance(val, str):
        cleaned = val.replace("Z", "")
        if "." in cleaned:
            return datetime.datetime.fromisoformat(cleaned)
        return datetime.datetime.strptime(cleaned, "%Y-%m-%d %H:%M:%S") if " " in cleaned else datetime.datetime.fromisoformat(cleaned)
    if isinstance(val, int):
        return datetime.datetime(val, 1, 1)
    return val

def to_iso(dt):
    return dt.strftime("%Y-%m-%dT%H:%M:%S.000Z")

def random_date_between(start_dt, end_dt):
    start = to_dt(start_dt)
    end = to_dt(end_dt)
    if start > end:
        start, end = end, start
    delta_secs = max(0, int((end - start).total_seconds()))
    rand_secs = random.randint(0, delta_secs)
    return start + datetime.timedelta(seconds=rand_secs)

def random_date(start_year=2020, end_year=2025, max_now=True):
    start_dt = datetime.datetime(start_year, 1, 1)
    end_dt = datetime.datetime(end_year, 12, 31, 23, 59, 59)
    if max_now and end_dt > NOW:
        end_dt = NOW
    if start_dt > end_dt:
        start_dt = end_dt - datetime.timedelta(days=1)
    dt = random_date_between(start_dt, end_dt)
    return to_iso(dt)

def generate_phase_2():
    USER = []
    USER_AUTH = []
    RECORDS = []
    PROFILE = []
    USER_STATISTICS = []

    for i in range(1, NUM_USERS + 1):
        user_status = random.choices(USER_STATUS, weights=[5, 70, 15, 4, 3, 3])[0]
        status_id = user_status["id"]
        status_name = user_status["statusName"]
        
        record_id = generate(size=10)
        user_id = generate(size=10)
        
        USER.append({
            "userId": user_id,
            "profileStatusId": random.choices([p["id"] for p in PROFILE_STATUS], weights=[20, 40, 40])[0],
            "userStatusId": status_id,
            "recordId": record_id
        })
        
        date_created = random_date(2020, 2025)
        date_created_dt = to_dt(date_created)
        date_expires = None
        description = "User created or status updated"
        if status_name == "Suspended":
            expires_dt = NOW + datetime.timedelta(days=30)
            date_expires = to_iso(expires_dt)
            description = "Suspended for terms violation"
        elif status_name == "Banned":
            description = "Banned permanently"

        RECORDS.append({
            "recordId": record_id,
            "userId": user_id,
            "adminId": random.choice(["admin1", "admin2", "admin3"]), # Placeholder admin
            "userStatusId": status_id,
            "dateCreated": date_created,
            "description": description,
            "dateExpires": date_expires
        })
        
        fn = random.choice(FILIPINO_FIRST_NAMES)
        ln = random.choice(FILIPINO_LAST_NAMES)
        email = f"{fn.lower()}.{ln.lower()}{i}@example.com"
        
        USER_AUTH.append({
            "userId": user_id,
            "email": email,
            "passwordHash": "$2a$10$LpZbWQR6c5vtzloEBHOboeCqR5U9vuHYdXpf3q1c5.PSgBUFlUNH2", 
            "lastLogin": to_iso(random_date_between(date_created_dt, NOW))
        })
        
        job = random.choice(["Software Engineer", "Manager", "Analyst", "Consultant", "Director", "Student"])
        company = random.choice(COMPANIES)
        name = f"{fn} {ln}"
        
        degree_id = random.choice([d["id"] for d in DEGREE])
        birthday = random_date(1960, 2002)
        birth_year = int(birthday.split("-")[0])
        batch = random.randint(birth_year + 20, 2025)

        gender = random.choice(["Male", "Female"])
        PROFILE.append({
            "userId": user_id,
            "userName": name,
            "gender": gender,
            "bio": f"A proud alumnus of University of San Jose - Recoletos. Batch of {batch}.",
            "email": email,
            "phone": f"+63 917 123 {random.randint(1000, 9999)}",
            "location": random.choice(["Cebu City, Philippines", "Manila, Philippines", "Davao, Philippines", "Abroad"]),
            "currentJob": job,
            "company": company,
            "profileImage": "/uploads/profile-image.jpg",
            "degreeId": degree_id,
            "batch": batch,
            "birthday": birthday
        })
        
        USER_STATISTICS.append({
            "userId": user_id,
            "dateRegistered": date_created,
            "userConnections": 0,
            "eventsAttended": 0,
            "eventsCreated": 0,
            "bulletinsCreated": 0,
            "commentsWritten": 0,
            "achievements": 0,
            "donatedAmount": 0,
        })

    return USER, USER_AUTH, RECORDS, PROFILE, USER_STATISTICS

# ----------------- PHASE 3: User Relationships & Accolades -----------------

def get_connection_status_id(name):
    return next(s["id"] for s in CONNECTION_STATUS if s["connectionName"] == name)

def get_achievement_id(category, tier=1):
    return next(a["id"] for a in ACHIEVEMENTS if a["achievementCategory"] == category and a["achievementTier"] == tier)

def generate_phase_3(USER, USER_STATISTICS):
    USER_CONNECTIONS = []
    USER_ACHIEVEMENT = []
    user_reg_map = {s["userId"]: to_dt(s["dateRegistered"]) for s in USER_STATISTICS}
    
    # 1. Connections (Erdős-Rényi G(n, p) bidirectional graph)
    user_ids = [u["userId"] for u in USER]
    p_connect = 0.12
    
    for i in range(len(user_ids)):
        for j in range(i + 1, len(user_ids)):
            if random.random() < p_connect:
                uid1 = user_ids[i]
                uid2 = user_ids[j]
                
                status_name_1 = random.choices(["Requesting", "Accepted", "Blocking"], weights=[10, 70, 20])[0]
                status_id_1 = get_connection_status_id(status_name_1)
                
                start_connect = max(user_reg_map.get(uid1, datetime.datetime(2025, 1, 1)),
                                    user_reg_map.get(uid2, datetime.datetime(2025, 1, 1)))
                date_updated = to_iso(random_date_between(start_connect, NOW))
                
                # Bilateral connection entries
                USER_CONNECTIONS.append({
                    "id": generate(size=10),
                    "userId": uid1,
                    "friendId": uid2,
                    "connectionStatusId": status_id_1, 
                    "dateUpdated": date_updated
                })
                
                if status_name_1 == "Requesting":
                    status_name_2 = "Requested"
                elif status_name_1 == "Blocking":
                    status_name_2 = "Blocked"
                else:
                    status_name_2 = status_name_1
                    
                status_id_2 = get_connection_status_id(status_name_2)
                USER_CONNECTIONS.append({
                    "id": generate(size=10),
                    "userId": uid2,
                    "friendId": uid1,
                    "connectionStatusId": status_id_2,
                    "dateUpdated": date_updated
                })

    # 2. Base Achievements
    for uid in user_ids:
        # Check 1-Year Club dynamically
        user_stats = next((s for s in USER_STATISTICS if s["userId"] == uid), None)
        if user_stats:
            date_registered = to_dt(user_stats["dateRegistered"])
            one_year_later = date_registered + datetime.timedelta(days=365)
            three_year_later = date_registered + datetime.timedelta(days=365 * 3)
            ten_year_later = date_registered + datetime.timedelta(days=365 * 10)
            
            if NOW > ten_year_later:
                USER_ACHIEVEMENT.append({
                    "id": generate(size=10),
                    "userId": uid,
                    "achievementId": get_achievement_id(1, 3),
                    "achievementTier": 3,
                    "achievedDate": to_iso(ten_year_later)
                })
            if NOW > three_year_later:
                USER_ACHIEVEMENT.append({
                    "id": generate(size=10),
                    "userId": uid,
                    "achievementId": get_achievement_id(1, 2),
                    "achievementTier": 2,
                    "achievedDate": to_iso(three_year_later)
                })
            if NOW > one_year_later:
                USER_ACHIEVEMENT.append({
                    "id": generate(size=10),
                    "userId": uid,
                    "achievementId": get_achievement_id(1, 1),
                    "achievementTier": 1,
                    "achievedDate": to_iso(one_year_later)
                })
                
        # 5% chance to be READS Alumni
        if random.random() < 0.05:
            user_reg = user_reg_map.get(uid, datetime.datetime(2025, 1, 1))
            USER_ACHIEVEMENT.append({
                "id": generate(size=10),
                "userId": uid,
                "achievementId": get_achievement_id(10000, 1),
                "achievementTier": 1,
                "achievedDate": to_iso(random_date_between(user_reg, NOW))
            })
            
        # Give Verified achievement if status is Official
        user_obj = next((u for u in USER if u["userId"] == uid), None)
        if user_obj:
            status_name = next((s["statusName"] for s in USER_STATUS if s["id"] == user_obj["userStatusId"]), "")
            if status_name == "Official":
                user_reg = user_reg_map.get(uid, datetime.datetime(2025, 1, 1))
                USER_ACHIEVEMENT.append({
                    "id": generate(size=10),
                    "userId": uid,
                    "achievementId": get_achievement_id(10001, 1),
                    "achievementTier": 1,
                    "achievedDate": to_iso(random_date_between(user_reg, NOW))
                })
            
    return USER_CONNECTIONS, USER_ACHIEVEMENT

# ----------------- PHASE 4: Content Generation -----------------

def generate_phase_4(USER, USER_STATISTICS):
    ADMIN = []
    LOCATION = []
    BULLETIN = []
    EVENTS = []
    user_reg_map = {s["userId"]: to_dt(s["dateRegistered"]) for s in USER_STATISTICS}
    
    # 1. ADMIN
    ADMIN.append({
        "username": "admin1",
        "passwordHash": "$2a$10$LpZbWQR6c5vtzloEBHOboeCqR5U9vuHYdXpf3q1c5.PSgBUFlUNH2", 
        "lastLogin": to_iso(random_date_between(datetime.datetime(2025, 1, 1), NOW))
    })
    ADMIN.append({
        "username": "admin2",
        "passwordHash": "$2a$10$LpZbWQR6c5vtzloEBHOboeCqR5U9vuHYdXpf3q1c5.PSgBUFlUNH2", 
        "lastLogin": to_iso(random_date_between(datetime.datetime(2025, 1, 1), NOW))
    })
    ADMIN.append({
        "username": "admin3",
        "passwordHash": "$2a$10$LpZbWQR6c5vtzloEBHOboeCqR5U9vuHYdXpf3q1c5.PSgBUFlUNH2", 
        "lastLogin": to_iso(random_date_between(datetime.datetime(2025, 1, 1), NOW))
    })
    
    # 2. LOCATION (9-digit PSGC codes aligned with PSGC prefetch & auto-complete modal)
    locations_base = [
        {"osm_id": "459927080", "region_code": "070000000", "province": "Cebu", "province_code": "072200000", "city_municipality": "City of Cebu", "city_code": "072217000", "barangay": "Banilad", "landmark": "University of San Carlos Talamban Campus", "street": "Prince Street", "lat": 10.3559376, "lng": 123.9071538},
        {"osm_id": "226488304", "region_code": "070000000", "province": "Cebu", "province_code": "072200000", "city_municipality": "City of Cebu", "city_code": "072217000", "barangay": "Carreta", "landmark": "Cebu Technological University", "street": "M.J. Cuenco Avenue", "lat": 10.2965937, "lng": 123.9065431},
        {"osm_id": "155927183", "region_code": "070000000", "province": "Cebu", "province_code": "072200000", "city_municipality": "City of Cebu", "city_code": "072217000", "barangay": "Sambag I", "landmark": "Cebu Normal University", "street": "Osmeña Boulevard", "lat": 10.3016486, "lng": 123.8967853},
        {"osm_id": "155748501", "region_code": "070000000", "province": "Cebu", "province_code": "072200000", "city_municipality": "City of Cebu", "city_code": "072217000", "barangay": "Lahug", "landmark": "University of Southern Philippines Foundation", "street": "Salinas Drive", "lat": 10.3285606, "lng": 123.9008849},
        {"osm_id": "155643436", "region_code": "070000000", "province": "Cebu", "province_code": "072200000", "city_municipality": "City of Cebu", "city_code": "072217000", "barangay": "Duljo Fatima", "landmark": "Cebu Institute of Technology - University", "street": "Natalio Bacalso Avenue", "lat": 10.2957783, "lng": 123.8804425}
    ]
    for base in locations_base:
        LOCATION.append({
            "id": generate(size=10),
            "regionCode": base["region_code"],
            "province": base["province"],
            "provinceCode": base["province_code"],
            "cityMunicipality": base["city_municipality"],
            "cityCode": base["city_code"],
            "barangay": base["barangay"],
            "landmark": base["landmark"],
            "street": base["street"],
            "lat": base["lat"],
            "lng": base["lng"]
        })
        
    # 3. BULLETIN
    NUM_BULLETINS = 30
    user_ids = [u["userId"] for u in USER]
    for i in range(1, NUM_BULLETINS + 1):
        bid = generate(size=10)
        author_id = random.choice(user_ids)
        content_status = random.choice(CONTENT_STATUS)
        content_status_id = content_status["id"]
        
        author_reg = user_reg_map.get(author_id, datetime.datetime(2025, 1, 1))
        # bulletinDate is between author registration and NOW (at least 1 day before NOW to allow reviews)
        bulletin_date_dt = random_date_between(author_reg, max(author_reg, NOW - datetime.timedelta(days=1)))
        bulletin_date = to_iso(bulletin_date_dt)
        
        review_date = None
        if content_status["statusName"] != "Pending":
            # review happens after bulletin date, but never in the future
            review_dt = random_date_between(bulletin_date_dt, NOW)
            review_date = to_iso(review_dt)
        
        bulletin_category = random.choice(BULLETIN_CATEGORY)
        bulletin_category_id = bulletin_category["id"]
        bulletin_category_name = bulletin_category["bulletinCategoryName"]
        bulletin_image = "/uploads/bulletin-image.jpg"

        match bulletin_category_name:
            case "Announcements":
                bulletin_image = "/uploads/bulletin-image.jpg"
            case "Careers":
                bulletin_image = "/uploads/bulletin-careers.jpg"
            case "Success Stories":
                bulletin_image = "/uploads/bulletin-success.jpg"
            case "Donations":
                bulletin_image = "/uploads/bulletin-donations.jpg"
            case "Others":
                bulletin_image = None
            case _:
                bulletin_image = None
        
        BULLETIN.append({
            "id": bid,
            "adminId": random.choice(["admin1", "admin2", "admin3"]),
            "userId": author_id,
            "contentStatusId": content_status_id,
            "bulletinCategoryId": bulletin_category_id,
            "bulletinDate": bulletin_date,
            "reviewDate": review_date,
            "title": f"Community Update {i}",
            "readTimeMinutes": random.randint(2, 10),
            "content": f"Lorem ipsum dolor sit amet. Content for bulletin {i}.",
            "bulletinImage": bulletin_image,
            "adminNotes": None
        })
        
    # 4. EVENTS
    NUM_EVENTS = 20
    official_users = [u for u in USER if next((s["statusName"] for s in USER_STATUS if s["id"] == u["userStatusId"]), "") == "Official"]
    if not official_users:
        official_users = USER
        
    for i in range(1, NUM_EVENTS + 1):
        eid = generate(size=10)
        organizer = random.choice(official_users)
        organizer_id = organizer["userId"]
        status = random.choice(EVENT_STATUS)
        status_id = status["id"]
        status_name = status["statusName"]
        location_id = random.choice([l["id"] for l in LOCATION])
        event_category = random.choice(EVENT_CATEGORY)
        event_category_id = event_category["id"]
        event_category_name = event_category["eventCategoryName"]
        author_reg = user_reg_map.get(organizer_id, datetime.datetime(2025, 1, 1))
        event_image = "/uploads/events-image.jpg"

        match event_category_name:
            case "Conference":
                event_image = "/uploads/events-conference.jpg"
            case "Networking":
                event_image = "/uploads/events-networking.jpg"
            case "Reunion":
                event_image = "/uploads/events-reunion.jpg"
            case "Sports":
                event_image = "/uploads/events-sports.jpg"
            case "Virtual":
                event_image = "/uploads/events-virtual.jpg"
            case "Workshop":
                event_image = "/uploads/events-workshop.jpg"
            case _:
                event_image = "/uploads/alumni-logo.jpg"

        if status_name == "Concluded":
            # Concluded events happened in the past
            event_date_dt = random_date_between(author_reg + datetime.timedelta(days=10), NOW - datetime.timedelta(days=1))
            event_date = to_iso(event_date_dt)
            # Review happened before event date and is <= NOW
            review_dt = random_date_between(author_reg, event_date_dt)
            review_date = to_iso(review_dt)
        elif status_name in ["Approved", "Cancelled", "Archived"]:
            # Events can be upcoming (or recently past)
            event_date_dt = random_date_between(NOW - datetime.timedelta(days=30), datetime.datetime(2027, 6, 30))
            event_date = to_iso(event_date_dt)
            # Admin review must have happened in the past (<= NOW)
            review_dt = random_date_between(author_reg, NOW)
            review_date = to_iso(review_dt)
        else: # "Pending"
            event_date_dt = random_date_between(NOW + datetime.timedelta(days=1), datetime.datetime(2027, 12, 31))
            event_date = to_iso(event_date_dt)
            review_date = None
        
        modality = random.choice(["In-Person", "Hybrid", "Virtual"])
        if event_category_name == "Virtual":
            modality = "Virtual"
            
        start_hour = random.randint(8, 16)
        duration_hours = random.randint(1, 4)
        end_hour = start_hour + duration_hours
        
        # JS Temporal format (HH:MM:SS)
        start_time = f"{start_hour:02d}:00:00"
        end_time = f"{end_hour:02d}:00:00"
            
        EVENTS.append({
            "id": eid,
            "adminId": random.choice(["admin1", "admin2", "admin3"]),
            "authorId": organizer_id,
            "eventStatusId": status_id,
            "locationId": location_id,
            "eventCategoryId": event_category_id,
            "eventDate": event_date,
            "reviewDate": review_date,
            "title": f"Awesome Event {i}",
            "description": f"Detailed description for event {i}.",
            "startTime": start_time,
            "endTime": end_time,
            "responses": 0,
            "modality": modality,
            "eventImage": event_image
        })
        
    return ADMIN, LOCATION, BULLETIN, EVENTS

# ----------------- PHASE 5: User Interactions & Activity -----------------

def generate_phase_5(USER, BULLETIN, EVENTS, USER_STATISTICS, USER_CONNECTIONS, USER_ACHIEVEMENT):
    COMMENTS = []
    COMMENT_LIKES = []
    DONATIONS = []
    USER_RSVP = []
    BULLETIN_LIKES = []
    
    user_ids = [u["userId"] for u in USER]
    user_reg_map = {s["userId"]: to_dt(s["dateRegistered"]) for s in USER_STATISTICS}
    
    # 1. COMMENTS
    NUM_COMMENTS = 100
    public_status_ids = [s["id"] for s in CONTENT_STATUS if s["statusName"] in ["Approved", "Archived"]]
    public_bulletins = [b for b in BULLETIN if b["contentStatusId"] in public_status_ids]
    if not public_bulletins:
        public_bulletins = BULLETIN

    for i in range(1, NUM_COMMENTS + 1):
        author_id = random.choice(user_ids)
        bulletin = random.choice(public_bulletins)
        
        author_reg = user_reg_map.get(author_id, datetime.datetime(2025, 1, 1))
        bulletin_approved_dt = to_dt(bulletin.get("reviewDate") or bulletin["bulletinDate"])
        earliest_comment = max(author_reg, bulletin_approved_dt)
        comment_dt = random_date_between(earliest_comment, NOW)
        comment_date = to_iso(comment_dt)
        
        COMMENTS.append({
            "id": generate(size=10),
            "userId": author_id,
            "bulletinId": bulletin["id"],
            "commentDate": comment_date,
            "comment": f"This is comment {i}",
            "likes": 0
        })

    # 2. COMMENT_LIKES
    for comment in COMMENTS:
        num_likes = random.randint(0, min(15, len(user_ids)))
        likers = random.sample(user_ids, num_likes)
        for uid in likers:
            COMMENT_LIKES.append({
                "id": generate(size=10),
                "userId": uid,
                "commentId": comment["id"],
                "isLiked": True
            })
        comment["likes"] = num_likes
        
    # 3. DONATIONS
    NUM_DONATIONS = 50
    for i in range(1, NUM_DONATIONS + 1):
        uid = random.choice(user_ids)
        donor_reg = user_reg_map.get(uid, datetime.datetime(2025, 1, 1))
        donation_amount = random.choice([500.0, 1000.0, 5000.0, 10000.0, 25000.0])
        status = random.choice(DONATION_STATUS)
        status_id = status["id"]
        ALPHABET = "23456789BCDFGHJKLMNPQRSTVWXYZ"
        bank_name = random.choice(["GCASH", "PAYMAYA", "GRAB_PAY", "QRPH", "CARD"])
        donation_dt = random_date_between(donor_reg, NOW)
        
        DONATIONS.append({
            "id": generate(size=10),
            "donationReference": f"DON-{generate(ALPHABET, size=3)}-{generate(ALPHABET, size=3)}",
            "userId": uid,
            "bankName": bank_name,
            "donationStatusId": status_id,
            "donationDate": to_iso(donation_dt),
            "donationAmount": donation_amount,
            "donationAmountPhp": f"₱{donation_amount:,.2f}",
            "donationAnonymous": random.choice([True, False]),
            "donationEmail": f"donor{i}@example.com"
        })
        
    # 4. USER_RSVP
    for event in EVENTS:
        num_rsvps = random.randint(5, 15)
        attendees = random.sample(user_ids, num_rsvps)
        valid_status_ids = [s["id"] for s in EVENT_STATUS if s["statusName"] == "Concluded"]
        going_count = 0
        for uid in attendees:
            is_attending = random.choice([True, False])
            if is_attending:
                going_count += 1
            is_valid = (event["eventStatusId"] in valid_status_ids) if is_attending else False
            USER_RSVP.append({
                "id": generate(size=10),
                "userId": uid,
                "eventId": event["id"],
                "isAttending": is_attending,
                "isValid": is_valid
            })
        event["responses"] = going_count

    # 5. BULLETIN_LIKES
    for bulletin in BULLETIN:
        num_likes = random.randint(0, 15)
        likers = random.sample(user_ids, min(num_likes, len(user_ids)))
        for uid in likers:
            BULLETIN_LIKES.append({
                "id": generate(size=10),
                "userId": uid,
                "bulletinId": bulletin["id"],
                "isLiked": random.choice([True, True, True, False])
            })
            
    # 6. Finalize USER_STATISTICS and dynamic interaction achievements
    for stat in USER_STATISTICS:
        uid = stat["userId"]
        user_reg = to_dt(stat["dateRegistered"])
        
        # Connections count (bilateral means we just look for matching userId)
        accepted_status_id = get_connection_status_id("Accepted")
        stat["userConnections"] = sum(1 for c in USER_CONNECTIONS if c["userId"] == uid and c["connectionStatusId"] == accepted_status_id)
        
        # Only count valid and affirmative RSVPs
        attended_count = sum(1 for r in USER_RSVP if r["userId"] == uid and r["isAttending"] and r.get("isValid", False))
        stat["eventsAttended"] = attended_count
        
        events_count = sum(1 for e in EVENTS if e["authorId"] == uid)
        stat["eventsCreated"] = events_count

        bulletin_count = sum(1 for b in BULLETIN if b["userId"] == uid)
        stat["bulletinsCreated"] = bulletin_count

        comment_count = sum(1 for c in COMMENTS if c["userId"] == uid)
        stat["commentsWritten"] = comment_count
        
        completed_status_id = next(s["id"] for s in DONATION_STATUS if s["statusName"] == "Completed")
        total_donated_public = sum(d["donationAmount"] for d in DONATIONS 
            if d["userId"] == uid and d["donationStatusId"] == completed_status_id)
        stat["donatedAmount"] = total_donated_public

        def award_achievement(cat_id, tier = 1):
            USER_ACHIEVEMENT.append({
                "id": generate(size=10),
                "userId": uid,
                "achievementId": get_achievement_id(cat_id, tier),
                "achievementTier": tier,
                "achievedDate": to_iso(random_date_between(user_reg, NOW))
            })
        
        if total_donated_public > 0:
            award_achievement(2, 1)
                
        if attended_count >= 15:
            award_achievement(3, 3)
        if attended_count >= 5:
            award_achievement(3, 2)
        if attended_count >= 1:
            award_achievement(3, 1)
            
        if bulletin_count >= 5:
            award_achievement(4, 2)
        if bulletin_count >= 1:
            award_achievement(4, 1)
            
        if comment_count >= 50:
            award_achievement(5, 2)
        if comment_count >= 10:
            award_achievement(5, 1)
            
        stat["achievements"] = sum(1 for a in USER_ACHIEVEMENT if a["userId"] == uid)
            
    return COMMENTS, DONATIONS, USER_RSVP, BULLETIN_LIKES, COMMENT_LIKES

# ----------------- PHASE 6: Accomplishments & Hall of Fame -----------------

DEGREE_BOARD_EXAMS = {
    "BSME": "Mechanical Engineer Licensure Examination",
    "BSCE": "Civil Engineer Licensure Examination",
    "BSIE": "Certified Industrial Engineer Examination",
    "BSEE": "Registered Electrical Engineer Licensure Examination",
    "BSECE": "Electronics Engineer Licensure Examination",
    "BSCpE": "Certified Computer Engineer Examination",
}

ACCOMPLISHMENT_TEMPLATES = {
    "Postgraduate Studies": [
        ("Completed Master of Engineering in Structural Systems", "Graduated with thesis honors focusing on resilient concrete structures in Visayas."),
        ("Completed M.S. in Renewable Energy Systems", "Published graduate capstone on microgrid load balancing for island communities."),
        ("Doctor of Engineering Candidate in Robotics", "Advanced to doctoral candidacy with full university fellowship."),
    ],
    "Research Grant": [
        ("DOST-PCIEERD Sustainable Infrastructure Grant", "Lead investigator for a 24-month flood mitigation telemetry research grant."),
        ("ASEAN Green Manufacturing Innovation Grant", "Awarded regional research funding for industrial energy optimization."),
        ("IEEE Smart Grid Embedded Systems Grant", "Co-authored funded research on low-cost substation fault diagnostics."),
    ],
    "Speaking Immersion": [
        ("Keynote Speaker at Visayas Engineering Summit", "Delivered plenary address on AI-assisted engineering design workflows."),
        ("Panelist at Philippine Semiconductor & Systems Forum", "Shared industry perspectives on firmware reliability and hardware testing."),
        ("Guest Lecturer for USJ-R SEA Industry Immersion", "Mentored senior engineering students on project management and ethics."),
    ],
    "Award / Honor": [
        ("Outstanding Young Engineer Award — Region VII", "Recognized for community-centered engineering leadership and public service."),
        ("Best Technical Paper Award — National Engineering Congress", "Awarded first place among 85 peer-reviewed papers nationwide."),
        ("Corporate Innovation Excellence Medalist", "Honored for spearheading zero-downtime plant automation upgrades."),
    ],
    "Other": [
        ("Founded Cebu Open Hardware Makerspace", "Established a community workshop supporting student and alumni engineering prototypes."),
        ("Published Engineering Review Handbook", "Authored an open-access board review problem set adopted by local reviewees."),
    ],
}

HALL_OF_FAME_BANNER_POOL = [
    "/images/bulletin-success.jpg",
    "/images/bulletin-image.jpg",
    "/images/events-conference.jpeg",
    None,
]

def generate_phase_6(USER, PROFILE, USER_STATISTICS, USER_ACHIEVEMENT):
    ACCOMPLISHMENTS = []
    HALL_OF_FAME = []

    user_status_by_id = {s["id"]: s["statusName"] for s in USER_STATUS}
    acc_status_by_name = {s["statusName"]: s["id"] for s in ACCOMPLISHMENT_STATUS}
    acc_cat_by_name = {c["categoryName"]: c["id"] for c in ACCOMPLISHMENT_CATEGORY}
    content_status_by_name = {s["statusName"]: s["id"] for s in CONTENT_STATUS}
    profile_by_user = {p["userId"]: p for p in PROFILE}
    degree_by_id = {d["id"]: d for d in DEGREE}
    degree_by_abbr = {d["degreeAbbr"]: d for d in DEGREE}
    user_reg_map = {s["userId"]: to_dt(s["dateRegistered"]) for s in USER_STATISTICS}

    active_users = [
        u for u in USER
        if user_status_by_id.get(u["userStatusId"]) in ("Regular", "Official")
    ]
    if not active_users:
        active_users = list(USER)

    # Group active users by degree for rich cross-department representation
    users_by_degree = {}
    for u in active_users:
        prof = profile_by_user.get(u["userId"])
        if prof:
            users_by_degree.setdefault(prof["degreeId"], []).append(u)

    def pick_user_for_degree(deg_id, fallback_idx=0):
        candidates = users_by_degree.get(deg_id)
        if candidates:
            return random.choice(candidates)
        return active_users[fallback_idx % len(active_users)]

    # 1. Generate realistic mock Accomplishments across active alumni users
    # Deterministic plan guarantees every category, status, consent, board topnotcher/passer,
    # and multi-entry submissionBatchId sizes (1..5) appear in every generated dataset.
    batch_plans = [
        # Batch of 1: Verified Topnotcher, full_name consent
        {"size": 1, "consent": "full_name", "edu": "1", "entries": [
            {"category": "Board / Licensure Exam", "status": "Verified", "topnotcher": True, "rank": 2}
        ]},
        # Batch of 2: Verified Topnotcher + Postgraduate, general_terms consent
        {"size": 2, "consent": "general_terms", "edu": "2", "entries": [
            {"category": "Board / Licensure Exam", "status": "Verified", "topnotcher": True, "rank": 5},
            {"category": "Postgraduate Studies", "status": "Verified"},
        ]},
        # Batch of 3: Mix of Verified passer, Review, and Dubious; full_name consent
        {"size": 3, "consent": "full_name", "edu": "3", "entries": [
            {"category": "Board / Licensure Exam", "status": "Verified", "topnotcher": False},
            {"category": "Research Grant", "status": "Review"},
            {"category": "Speaking Immersion", "status": "Dubious"},
        ]},
        # Batch of 4: Internal-only consent (must NEVER be linked to HallOfFame!)
        {"size": 4, "consent": "internal_only", "edu": "4", "entries": [
            {"category": "Board / Licensure Exam", "status": "Verified", "topnotcher": True, "rank": 8},
            {"category": "Award / Honor", "status": "Verified"},
            {"category": "Other", "status": "Review"},
            {"category": "Postgraduate Studies", "status": "Archived"},
        ]},
        # Batch of 5 (maximum allowed per submission form): full_name consent
        {"size": 5, "consent": "full_name", "edu": "5", "edu_other": "Post-baccalaureate Diploma in Systems Engineering", "entries": [
            {"category": "Board / Licensure Exam", "status": "Verified", "topnotcher": True, "rank": 1},
            {"category": "Research Grant", "status": "Verified"},
            {"category": "Speaking Immersion", "status": "Verified"},
            {"category": "Award / Honor", "status": "Review"},
            {"category": "Other", "status": "Archived"},
        ]},
        # Additional batches ensuring all 6 degrees get consented accomplishments
        {"size": 2, "consent": "full_name", "edu": "1", "entries": [
            {"category": "Board / Licensure Exam", "status": "Verified", "topnotcher": True, "rank": 4},
            {"category": "Award / Honor", "status": "Verified"},
        ]},
        {"size": 2, "consent": "general_terms", "edu": "2", "entries": [
            {"category": "Board / Licensure Exam", "status": "Verified", "topnotcher": False},
            {"category": "Speaking Immersion", "status": "Verified"},
        ]},
        {"size": 2, "consent": "full_name", "edu": "1", "entries": [
            {"category": "Board / Licensure Exam", "status": "Review", "topnotcher": True, "rank": 9},
            {"category": "Research Grant", "status": "Verified"},
        ]},
        {"size": 1, "consent": "internal_only", "edu": "1", "entries": [
            {"category": "Board / Licensure Exam", "status": "Verified", "topnotcher": False},
        ]},
        {"size": 3, "consent": "general_terms", "edu": "2", "entries": [
            {"category": "Postgraduate Studies", "status": "Verified"},
            {"category": "Award / Honor", "status": "Rejected"},
            {"category": "Other", "status": "Dubious"},
        ]},
        {"size": 1, "consent": "full_name", "edu": "1", "entries": [
            {"category": "Board / Licensure Exam", "status": "Verified", "topnotcher": True, "rank": 7},
        ]},
        {"size": 2, "consent": "full_name", "edu": "3", "entries": [
            {"category": "Research Grant", "status": "Verified"},
            {"category": "Speaking Immersion", "status": "Review"},
        ]},
        {"size": 2, "consent": "internal_only", "edu": "1", "entries": [
            {"category": "Board / Licensure Exam", "status": "Rejected", "topnotcher": False},
            {"category": "Other", "status": "Review"},
        ]},
    ]

    for idx, plan in enumerate(batch_plans):
        deg = DEGREE[idx % len(DEGREE)]
        user_obj = pick_user_for_degree(deg["id"], idx)
        uid = user_obj["userId"]
        prof = profile_by_user.get(uid, {})
        user_deg = degree_by_id.get(prof.get("degreeId"), deg)
        deg_abbr = user_deg["degreeAbbr"]
        user_batch_year = prof.get("batch") or 2020
        user_reg = user_reg_map.get(uid, datetime.datetime(2024, 1, 1))

        submission_batch_id = str(uuid.uuid4())
        submitted_dt = random_date_between(user_reg, max(user_reg, NOW - datetime.timedelta(days=1)))
        submitted_iso = to_iso(submitted_dt)
        contact_phone = prof.get("phone") or f"+63 917 555 {random.randint(1000, 9999)}"
        edu_status = plan["edu"]
        edu_other = plan.get("edu_other")

        for entry_spec in plan["entries"]:
            cat_name = entry_spec["category"]
            status_name = entry_spec["status"]
            is_board = (cat_name == "Board / Licensure Exam")

            exam_name = None
            exam_year = None
            board_rank = None
            board_rating = None

            if is_board:
                exam_name = DEGREE_BOARD_EXAMS.get(deg_abbr, "Philippine Engineering Licensure Examination")
                min_exam_year = min(max(user_batch_year, 2000), NOW.year)
                exam_year = random.randint(min_exam_year, NOW.year)
                if entry_spec.get("topnotcher"):
                    board_rank = entry_spec.get("rank") or random.randint(1, 10)
                    board_rating = round(random.uniform(89.0, 94.8), 2)
                    title = f"Top {board_rank} Placer — {exam_year} {exam_name}"
                    details = f"Placed Rank #{board_rank} nationally with a board rating of {board_rating:.2f}% in the {exam_year} {exam_name}."
                else:
                    board_rank = None
                    board_rating = round(random.uniform(78.5, 88.8), 2)
                    title = f"Board Exam Passer — {exam_year} {exam_name}"
                    details = f"Successfully passed the {exam_year} {exam_name} with a rating of {board_rating:.2f}%."
            else:
                tpl_title, tpl_details = random.choice(ACCOMPLISHMENT_TEMPLATES[cat_name])
                title = f"{tpl_title} ({deg_abbr})"
                details = tpl_details

            review_date = None
            admin_id = None
            admin_notes = None
            if status_name != "Review":
                if status_name == "Rejected":
                    # Keep generated Rejected entries within the 30-day window before auto-archiving
                    min_reject_dt = max(submitted_dt, NOW - datetime.timedelta(days=20))
                    review_dt = random_date_between(min_reject_dt, NOW)
                else:
                    review_dt = random_date_between(submitted_dt, NOW)
                review_date = to_iso(review_dt)
                admin_id = random.choice(["admin1", "admin2", "admin3"])
                if status_name == "Verified":
                    admin_notes = "Verified against official PRC / institutional records."
                elif status_name == "Dubious":
                    admin_notes = "Pending clearer supporting documentation from alumnus."
                elif status_name == "Rejected":
                    admin_notes = "Submission rejected: could not be verified against official records."
                elif status_name == "Archived":
                    admin_notes = "Archived after annual alumni reporting cycle."

            ACCOMPLISHMENTS.append({
                "id": generate(size=10),
                "userId": uid,
                "accomplishmentStatusId": acc_status_by_name[status_name],
                "accomplishmentCategoryId": acc_cat_by_name[cat_name],
                "submissionBatchId": submission_batch_id,
                "title": title,
                "details": details,
                "submittedAt": submitted_iso,
                "reviewDate": review_date,
                "adminId": admin_id,
                "adminNotes": admin_notes,
                "contactPhone": contact_phone,
                "educationStatus": edu_status,
                "educationStatusOther": edu_other,
                "publicationConsent": plan["consent"],
                "isBoardExam": is_board,
                "examName": exam_name,
                "examYear": exam_year,
                "boardRank": board_rank,
                "boardRating": board_rating,
                "attachmentPath": None,
                "attachmentOriginalName": None,
                "attachmentMimeType": None,
                "attachmentSize": None,
            })

    # 2. Generate realistic mock Hall of Fame entries
    # Filter consented accomplishments (ONLY full_name / general_terms may be linked)
    consented_accomplishments = [
        a for a in ACCOMPLISHMENTS
        if a["publicationConsent"] in ("full_name", "general_terms")
    ]
    verified_consented = [
        a for a in consented_accomplishments
        if a["accomplishmentStatusId"] == acc_status_by_name["Verified"]
    ]
    link_pool = verified_consented + [a for a in consented_accomplishments if a not in verified_consented]

    # Deterministic matrix covering all 6 degrees + SEA-wide (degreeId: None) + all 5 ContentStatuses
    hof_specs = [
        # Approved linked entries across all 6 degrees
        {"degree_abbr": "BSME", "status": "Approved", "link_idx": 0, "title_prefix": "Mechanical Engineering Licensure Excellence"},
        {"degree_abbr": "BSCE", "status": "Approved", "link_idx": 1, "title_prefix": "Civil Engineering Structural Distinction"},
        {"degree_abbr": "BSIE", "status": "Approved", "link_idx": 2, "title_prefix": "Industrial Engineering Systems Innovation"},
        {"degree_abbr": "BSEE", "status": "Approved", "link_idx": 3, "title_prefix": "Electrical Engineering Grid Leadership"},
        {"degree_abbr": "BSECE", "status": "Approved", "link_idx": 4, "title_prefix": "Electronics Engineering Research Spotlight"},
        {"degree_abbr": "BSCpE", "status": "Approved", "link_idx": 5, "title_prefix": "Computer Engineering Innovation Laureate"},
        # Approved SEA-wide entries (degreeId: None) — 1 linked, 2 standalone
        {"degree_abbr": None, "status": "Approved", "link_idx": 6, "title_prefix": "SEA Alumni Association Outstanding Board Achiever"},
        {"degree_abbr": None, "status": "Approved", "link_idx": None, "title_prefix": "USJ-R School of Engineering & Architecture Centennial Honorees"},
        {"degree_abbr": None, "status": "Approved", "link_idx": None, "title_prefix": "SEA Alumni Industry Mentorship & Scholarship Pioneers"},
        # Additional Approved degree entries for richer feed & BM25 corpus
        {"degree_abbr": "BSCE", "status": "Approved", "link_idx": None, "title_prefix": "Sustainable Visayas Bridge Engineering Recognition"},
        {"degree_abbr": "BSCpE", "status": "Approved", "link_idx": None, "title_prefix": "Open-Source Embedded Telemetry Innovation Showcase"},
        # Non-Approved statuses (Pending, Flagged, Rejected, Archived) — mix of linked and unlinked
        {"degree_abbr": "BSME", "status": "Pending", "link_idx": 7, "title_prefix": "Draft Spotlight: Thermal Energy Automation"},
        {"degree_abbr": None, "status": "Pending", "link_idx": None, "title_prefix": "Draft SEA-Wide Innovation Colloquium Feature"},
        {"degree_abbr": "BSEE", "status": "Flagged", "link_idx": 8, "title_prefix": "Flagged Review: Power Systems Patent Milestone"},
        {"degree_abbr": "BSIE", "status": "Rejected", "link_idx": None, "title_prefix": "Withdrawn Entry: Duplicate Citation Draft"},
        {"degree_abbr": "BSECE", "status": "Archived", "link_idx": None, "title_prefix": "2022 Archive: Regional Robotics Championship"},
        {"degree_abbr": None, "status": "Archived", "link_idx": None, "title_prefix": "2021 Archive: SEA Alumni Founders Commemoration"},
    ]

    acc_by_id = {a["id"]: a for a in ACCOMPLISHMENTS}

    for i, spec in enumerate(hof_specs):
        status_name = spec["status"]
        deg_abbr = spec["degree_abbr"]
        linked_acc = None
        if spec["link_idx"] is not None and spec["link_idx"] < len(link_pool):
            linked_acc = link_pool[spec["link_idx"]]

        degree_id = degree_by_abbr[deg_abbr]["id"] if deg_abbr else None

        if linked_acc:
            linked_prof = profile_by_user.get(linked_acc["userId"], {})
            alumnus_label = (
                linked_prof.get("userName", "SEA Alumnus")
                if linked_acc["publicationConsent"] == "full_name"
                else f"a USJ-R {deg_abbr or 'SEA'} Alumnus (Batch {linked_prof.get('batch', '2020')})"
            )
            title = f"{spec['title_prefix']}: {linked_acc['title']}"
            content = (
                f"The USJ-R School of Engineering and Architecture Alumni Association proudly honors "
                f"{alumnus_label} for achieving {linked_acc['title']}. "
                f"{linked_acc.get('details') or ''} "
                f"This milestone exemplifies Recoletos engineering rigor, community service, and technical leadership."
            ).strip()
            earliest_dt = to_dt(linked_acc["submittedAt"])
        else:
            title = spec["title_prefix"]
            scope_text = f"the {degree_by_abbr[deg_abbr]['degreeName']} ({deg_abbr}) community" if deg_abbr else "the entire School of Engineering and Architecture (SEA) community"
            content = (
                f"Celebrating distinguished contributions across {scope_text} at the University of San Jose - Recoletos. "
                f"Honorees recognized in this Hall of Fame feature demonstrated sustained excellence in licensure performance, "
                f"applied engineering research, industry leadership, and alumni mentorship."
            )
            earliest_dt = datetime.datetime(2023, 1, 1)

        created_dt = random_date_between(earliest_dt, max(earliest_dt, NOW - datetime.timedelta(hours=12)))
        review_date = None
        admin_notes = None
        if status_name != "Pending":
            review_dt = random_date_between(created_dt, NOW)
            review_date = to_iso(review_dt)
            if status_name == "Flagged":
                admin_notes = "Please double-check citation dates before public release."
            elif status_name == "Rejected":
                admin_notes = "Superseded by a consolidated Hall of Fame feature."
            elif status_name == "Archived":
                admin_notes = "Archived after annual Hall of Fame showcase rotation."
            elif status_name == "Approved":
                admin_notes = "Approved for public Hall of Fame showcase."

        HALL_OF_FAME.append({
            "id": generate(size=10),
            "adminId": random.choice(["admin1", "admin2", "admin3"]),
            "adminNotes": admin_notes,
            "accomplishmentId": linked_acc["id"] if linked_acc else None,
            "contentStatusId": content_status_by_name[status_name],
            "degreeId": degree_id,
            "createdAt": to_iso(created_dt),
            "reviewDate": review_date,
            "title": title,
            "readTimeMinutes": random.randint(2, 7),
            "content": content,
            "bannerImage": HALL_OF_FAME_BANNER_POOL[i % len(HALL_OF_FAME_BANNER_POOL)],
        })

    # 3. Award canonical "Hall of Fame" in-platform Achievement (category 10002, tier 1)
    #    idempotently to every user with an Approved HallOfFame entry linked to their Accomplishment
    hof_achievement_id = get_achievement_id(10002, 1)
    approved_status_id = content_status_by_name["Approved"]
    awarded_keys = {
        (ua["userId"], ua["achievementId"], ua["achievementTier"])
        for ua in USER_ACHIEVEMENT
    }

    for entry in HALL_OF_FAME:
        if entry["contentStatusId"] != approved_status_id or not entry["accomplishmentId"]:
            continue
        linked_acc = acc_by_id.get(entry["accomplishmentId"])
        if not linked_acc:
            continue
        uid = linked_acc["userId"]
        key = (uid, hof_achievement_id, 1)
        if key not in awarded_keys:
            awarded_keys.add(key)
            USER_ACHIEVEMENT.append({
                "id": generate(size=10),
                "userId": uid,
                "achievementId": hof_achievement_id,
                "achievementTier": 1,
                "achievedDate": entry["reviewDate"] or entry["createdAt"],
            })

    # Re-sync UserStatistic.achievements counts after Hall of Fame awards
    ach_counts = {}
    for ua in USER_ACHIEVEMENT:
        ach_counts[ua["userId"]] = ach_counts.get(ua["userId"], 0) + 1
    for stat in USER_STATISTICS:
        stat["achievements"] = ach_counts.get(stat["userId"], 0)

    return ACCOMPLISHMENTS, HALL_OF_FAME

def main():
    output_path = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "db.json")
    if "--output" in sys.argv:
        idx = sys.argv.index("--output")
        if idx + 1 >= len(sys.argv):
            raise SystemExit("Error: --output requires a file path argument")
        output_path = os.path.abspath(sys.argv[idx + 1])

    if "--empty" in sys.argv:
        empty_path = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "db-empty.json")
        shutil.copy(empty_path, output_path)
        print(f"Generated empty database at {output_path}")
        return

    USER, USER_AUTH, RECORDS, PROFILE, USER_STATISTICS = generate_phase_2()
    USER_CONNECTIONS, USER_ACHIEVEMENT = generate_phase_3(USER, USER_STATISTICS)
    ADMIN, LOCATION, BULLETIN, EVENTS = generate_phase_4(USER, USER_STATISTICS)
    COMMENTS, DONATIONS, USER_RSVP, BULLETIN_LIKES, COMMENT_LIKES = generate_phase_5(USER, BULLETIN, EVENTS, USER_STATISTICS, USER_CONNECTIONS, USER_ACHIEVEMENT)
    ACCOMPLISHMENTS, HALL_OF_FAME = generate_phase_6(USER, PROFILE, USER_STATISTICS, USER_ACHIEVEMENT)

    db = {
        "degrees": DEGREE,
        "connectionStatuses": CONNECTION_STATUS,
        "contentStatuses": CONTENT_STATUS,
        "eventStatuses": EVENT_STATUS,
        "userStatuses": USER_STATUS,
        "donationStatuses": DONATION_STATUS,
        "eventCategories": EVENT_CATEGORY,
        "bulletinCategories": BULLETIN_CATEGORY,
        # No time to implement this anymore :(
        "notificationType": [{"notificationTypeName": "System", "id": "c73701e6-1a17-4d8d-814c-20182ff01639"}],
        "profileStatuses": PROFILE_STATUS,
        "accomplishmentStatuses": ACCOMPLISHMENT_STATUS,
        "accomplishmentCategories": ACCOMPLISHMENT_CATEGORY,
        "achievements": ACHIEVEMENTS,
        "users": USER,
        "userAuths": USER_AUTH,
        "records": RECORDS,
        "profiles": PROFILE,
        "userStatistics": USER_STATISTICS,
        "userConnections": USER_CONNECTIONS,
        "userAchievements": USER_ACHIEVEMENT,
        "admins": ADMIN,
        "locations": LOCATION,
        "bulletins": BULLETIN,
        "events": EVENTS,
        "comments": COMMENTS,
        "donations": DONATIONS,
        "userRsvps": USER_RSVP,
        "bulletinLikes": BULLETIN_LIKES,
        "commentLikes": COMMENT_LIKES,
        "accomplishments": ACCOMPLISHMENTS,
        "hallOfFame": HALL_OF_FAME
    }

    with open(output_path, "w", encoding="utf-8") as f:
        json.dump(db, f, indent=4)
    print(f"Generated Phase 1-6 database at {output_path}")

if __name__ == "__main__":
    main()