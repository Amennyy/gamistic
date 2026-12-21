#include "AI/PFBotController.h"

#include "BehaviorTree/BehaviorTree.h"
#include "BehaviorTree/BlackboardComponent.h"
#include "Engine/World.h"
#include "GameModes/PFTDMGameMode.h"
#include "NavigationSystem.h"
#include "Perception/AIPerceptionComponent.h"
#include "Perception/AIPerceptionTypes.h"
#include "Perception/AISenseConfig_Hearing.h"
#include "Perception/AISenseConfig_Sight.h"
#include "Player/PFCharacter.h"
#include "ProjectFrontline.h"
#include "Weapons/PFWeaponComponent.h"

namespace
{
	const FName KeyTarget(TEXT("TargetActor"));
	const FName KeyLastSeen(TEXT("LastSeenLocation"));
	const FName KeyState(TEXT("BotState"));
}

APFBotController::APFBotController()
{
	PrimaryActorTick.bCanEverTick = true;

	BotPerception = CreateDefaultSubobject<UAIPerceptionComponent>(TEXT("BotPerception"));
	SetPerceptionComponent(*BotPerception);

	UAISenseConfig_Sight* Sight = CreateDefaultSubobject<UAISenseConfig_Sight>(TEXT("SightConfig"));
	Sight->SightRadius = 6000.f;
	Sight->LoseSightRadius = 7200.f;
	Sight->PeripheralVisionAngleDegrees = 55.f;	// 110 degrees total
	Sight->DetectionByAffiliation.bDetectEnemies = true;
	Sight->DetectionByAffiliation.bDetectNeutrals = false;
	Sight->DetectionByAffiliation.bDetectFriendlies = false;
	Sight->SetMaxAge(6.f);
	BotPerception->ConfigureSense(*Sight);

	UAISenseConfig_Hearing* Hearing = CreateDefaultSubobject<UAISenseConfig_Hearing>(TEXT("HearingConfig"));
	Hearing->HearingRange = 3200.f;
	Hearing->DetectionByAffiliation.bDetectEnemies = true;
	Hearing->DetectionByAffiliation.bDetectNeutrals = false;
	Hearing->DetectionByAffiliation.bDetectFriendlies = false;
	BotPerception->ConfigureSense(*Hearing);

	BotPerception->SetDominantSense(Sight->GetSenseImplementation());
	BotPerception->OnTargetPerceptionUpdated.AddDynamic(this, &APFBotController::OnPerceptionUpdated);
}

void APFBotController::OnPossess(APawn* InPawn)
{
	Super::OnPossess(InPawn);

	if (APFCharacter* Character = Cast<APFCharacter>(InPawn))
	{
		Character->BotTeam = BotTeam;
	}

	if (BehaviorTreeAsset)
	{
		RunBehaviorTree(BehaviorTreeAsset);
	}

	BotState = EPFBotState::Patrol;
	MoveToNextPatrolPoint();
}

APFCharacter* APFBotController::GetBotCharacter() const
{
	return Cast<APFCharacter>(GetPawn());
}

/* -------------------------------------------------------------------------- */
/* Spawning                                                                   */
/* -------------------------------------------------------------------------- */
void APFBotController::SpawnAndPossess(TSubclassOf<APFCharacter> CharacterClass)
{
	CachedCharacterClass = CharacterClass;
	RespawnBot();
}

void APFBotController::RespawnBot()
{
	UWorld* World = GetWorld();
	if (!World)
	{
		return;
	}

	if (APawn* OldPawn = GetPawn())
	{
		OldPawn->Destroy();
	}

	// Ask the game mode for a team-correct start point.
	AActor* Start = nullptr;
	if (APFTDMGameMode* GameMode = World->GetAuthGameMode<APFTDMGameMode>())
	{
		Start = GameMode->FindPlayerStart(this);
	}
	const FVector SpawnLocation = Start ? Start->GetActorLocation() + FVector(0, 0, 100) : FVector(0, 0, 120);
	const FRotator SpawnRotation = Start ? Start->GetActorRotation() : FRotator::ZeroRotator;

	FActorSpawnParameters Params;
	Params.SpawnCollisionHandlingOverride = ESpawnActorCollisionHandlingMethod::AlwaysSpawn;
	Params.Owner = this;

	APFCharacter* Bot = World->SpawnActor<APFCharacter>(
		CachedCharacterClass ? CachedCharacterClass : APFCharacter::StaticClass(),
		SpawnLocation, SpawnRotation, Params);
	if (!Bot)
	{
		UE_LOG(LogFrontline, Warning, TEXT("Bot spawn failed"));
		return;
	}

	Bot->BotTeam = BotTeam;
	Possess(Bot);

	// Face the middle of the map rather than a wall.
	Bot->SetActorRotation((FVector(0, 0, 0) - SpawnLocation).Rotation());
	Bot->Health->ResetHealth();
}

/* -------------------------------------------------------------------------- */
/* Perception                                                                 */
/* -------------------------------------------------------------------------- */
void APFBotController::OnPerceptionUpdated(AActor* Actor, FAIStimulus Stimulus)
{
	const APFCharacter* Other = Cast<APFCharacter>(Actor);
	const APFCharacter* Self = GetBotCharacter();
	if (!Other || !Self || Other == Self || Other->GetTeam() == BotTeam || Other->GetTeam() == EPFTeam::None)
	{
		return;
	}

	if (Stimulus.WasSuccessfullySensed())
	{
		const bool bNewTarget = TargetActor != Actor;
		TargetActor = Actor;
		LastKnownTargetLocation = Actor->GetActorLocation();
		MemoryUntil = GetWorld()->GetTimeSeconds() + 4.f;

		if (bNewTarget)
		{
			ReactionRemaining = ReactionTime;
			SetState(EPFBotState::Suspicious);
		}
		if (UBlackboardComponent* BB = GetBlackboardComponent())
		{
			BB->SetValueAsObject(KeyTarget, Actor);
			BB->SetValueAsVector(KeyLastSeen, LastKnownTargetLocation);
		}
		SetFocus(Actor);
	}
	else if (TargetActor == Actor)
	{
		// Lost sight: remember where they were and go look.
		MemoryUntil = GetWorld()->GetTimeSeconds() + 4.f;
		SetState(EPFBotState::Investigating);
		if (UBlackboardComponent* BB = GetBlackboardComponent())
		{
			BB->SetValueAsObject(KeyTarget, nullptr);
			BB->SetValueAsVector(KeyLastSeen, LastKnownTargetLocation);
		}
		ClearFocus(EAIFocusPriority::Gameplay);
		TargetActor = nullptr;
	}
}

void APFBotController::SetState(EPFBotState NewState)
{
	if (BotState == NewState)
	{
		return;
	}
	BotState = NewState;
	if (UBlackboardComponent* BB = GetBlackboardComponent())
	{
		BB->SetValueAsEnum(KeyState, static_cast<uint8>(NewState));
	}
	if (NewState != EPFBotState::Engaging)
	{
		StopFire();
	}
}

/* -------------------------------------------------------------------------- */
/* Tick                                                                       */
/* -------------------------------------------------------------------------- */
void APFBotController::Tick(float DeltaSeconds)
{
	Super::Tick(DeltaSeconds);

	APFCharacter* Bot = GetBotCharacter();
	if (!Bot || !Bot->IsAlive())
	{
		StopFire();
		return;
	}

	if (UBehaviorTree* Tree = BehaviorTreeAsset)
	{
		// A Behavior Tree owns decisions once assigned; C++ keeps perception and
		// the safety stops only.
		return;
	}

	UpdatePerceptionMemory(DeltaSeconds);

	if (TargetActor && !TargetActor->IsA<APFCharacter>())
	{
		TargetActor = nullptr;
	}

	if (TargetActor)
	{
		TickEngage(DeltaSeconds);
	}
	else if (BotState == EPFBotState::Investigating)
	{
		if (GetWorld()->GetTimeSeconds() > MemoryUntil)
		{
			SetState(EPFBotState::Patrol);
			MoveToNextPatrolPoint();
		}
		else if (GetMoveStatus() == EPathFollowingStatus::Idle)
		{
			MoveToLocation(LastKnownTargetLocation, 120.f, true, true, true, false, nullptr, true);
		}
	}
	else
	{
		TickPatrol(DeltaSeconds);
	}
}

void APFBotController::UpdatePerceptionMemory(float DeltaSeconds)
{
	if (TargetActor)
	{
		if (LineOfSightTo(TargetActor))
		{
			LastKnownTargetLocation = TargetActor->GetActorLocation();
			MemoryUntil = GetWorld()->GetTimeSeconds() + 4.f;
		}
		else if (GetWorld()->GetTimeSeconds() > MemoryUntil)
		{
			TargetActor = nullptr;
			SetState(EPFBotState::Investigating);
		}
	}
}

void APFBotController::TickPatrol(float DeltaSeconds)
{
	if (GetWorld()->GetTimeSeconds() < NextPatrolTime)
	{
		return;
	}
	if (GetMoveStatus() == EPathFollowingStatus::Idle)
	{
		MoveToNextPatrolPoint();
	}
	SetState(EPFBotState::Patrol);
}

void APFBotController::MoveToNextPatrolPoint()
{
	NextPatrolTime = GetWorld()->GetTimeSeconds() + FMath::FRandRange(3.f, 6.f);

	UNavigationSystemV1* Nav = UNavigationSystemV1::GetCurrent(GetWorld());
	FNavLocation Result;
	if (Nav && Nav->GetRandomReachablePointInRadius(GetPawn() ? GetPawn()->GetActorLocation() : FVector::ZeroVector, 2600.f, Result))
	{
		MoveToLocation(Result.Location, 100.f, true, true, true, false, nullptr, true);
	}
}

/* -------------------------------------------------------------------------- */
/* Engagement                                                                 */
/* -------------------------------------------------------------------------- */
void APFBotController::TickEngage(float DeltaSeconds)
{
	APFCharacter* Bot = GetBotCharacter();
	APFCharacter* Target = Cast<APFCharacter>(TargetActor);
	if (!Bot || !Target || !Target->IsAlive())
	{
		TargetActor = nullptr;
		SetState(EPFBotState::Patrol);
		return;
	}

	SetFocus(Target);

	const float Distance = FVector::Dist(Bot->GetActorLocation(), Target->GetActorLocation());
	if (Distance > EngageRange)
	{
		// Too far: close the gap instead of plinking.
		if (GetMoveStatus() == EPathFollowingStatus::Idle)
		{
			MoveToActor(Target, 1800.f, true, true, true, nullptr, true);
		}
		StopFire();
		return;
	}

	// Reaction time gates the first shot, like bots.js.
	if (ReactionRemaining > 0.f)
	{
		ReactionRemaining -= DeltaSeconds;
		StopFire();
		return;
	}

	SetState(EPFBotState::Engaging);
	StopMoving();

	if (UPFWeaponComponent* Weapon = Bot->FindComponentByClass<UPFWeaponComponent>())
	{
		if (Weapon->GetMagazineAmmo() <= 0)
		{
			SetState(EPFBotState::Reloading);
			Bot->ReloadWeapon();
			StopFire();
			return;
		}
	}

	if (IsAimedAtTarget())
	{
		TryStartFire();
	}
	else
	{
		StopFire();
	}
}

bool APFBotController::IsAimedAtTarget() const
{
	const APawn* Bot = GetPawn();
	if (!Bot || !TargetActor)
	{
		return false;
	}
	const FVector EyeLocation = Bot->GetPawnViewLocation();
	const FVector ToTarget = (TargetActor->GetActorLocation() - EyeLocation).GetSafeNormal();
	const float Dot = FVector::DotProduct(Bot->GetActorForwardVector(), ToTarget);
	// Allow a cone for the bot's aim error so it is not a laser.
	const float CosTolerance = FMath::Cos(FMath::DegreesToRadians(FireToleranceDegrees + AimErrorDegrees));
	return Dot >= CosTolerance;
}

void APFBotController::TryStartFire()
{
	if (bFiring)
	{
		return;
	}
	if (APFCharacter* Bot = GetBotCharacter())
	{
		Bot->StartFire();
		bFiring = true;
	}
}

void APFBotController::StopFire()
{
	if (!bFiring)
	{
		return;
	}
	if (APFCharacter* Bot = GetBotCharacter())
	{
		Bot->StopFire();
	}
	bFiring = false;
}
