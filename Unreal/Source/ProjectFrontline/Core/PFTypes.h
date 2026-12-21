// PROJECT FRONTLINE - shared gameplay types (mirrors shared/constants.js).

#pragma once

#include "CoreMinimal.h"
#include "PFTypes.generated.h"

UENUM(BlueprintType)
enum class EPFTeam : uint8
{
	None		UMETA(DisplayName = "None"),
	Halden		UMETA(DisplayName = "Task Force Halden"),
	Varkaan		UMETA(DisplayName = "Varkaan Legion")
};

UENUM(BlueprintType)
enum class EPFMatchState : uint8
{
	Warmup		UMETA(DisplayName = "Warmup"),
	Live		UMETA(DisplayName = "Live"),
	Ended		UMETA(DisplayName = "Ended")
};

UENUM(BlueprintType)
enum class EPFHitZone : uint8
{
	Head,
	Torso,
	Limb,
	Environment
};

UENUM(BlueprintType)
enum class EPFStance : uint8
{
	Standing,
	Crouching,
	Sliding,
	Prone
};

UENUM(BlueprintType)
enum class EPFBotState : uint8
{
	Idle,
	Patrol,
	Suspicious,
	Investigating,
	Engaging,
	TakingCover,
	Reloading,
	Searching,
	Dead
};

UENUM(BlueprintType)
enum class EPFObjectiveType : uint8
{
	ReachLocation,
	EliminateTargets,
	InteractWithObject,
	DefendPosition,
	CollectItem,
	SurviveDuration,
	Extract
};

/** Result of one authoritative shot, used for hit confirms and kill feed. */
USTRUCT(BlueprintType)
struct FPFShotResult
{
	GENERATED_BODY()

	UPROPERTY(BlueprintReadOnly)
	bool bHit = false;

	UPROPERTY(BlueprintReadOnly)
	EPFHitZone Zone = EPFHitZone::Environment;

	UPROPERTY(BlueprintReadOnly)
	float Damage = 0.f;

	UPROPERTY(BlueprintReadOnly)
	bool bLethal = false;

	UPROPERTY(BlueprintReadOnly)
	FVector ImpactPoint = FVector::ZeroVector;

	UPROPERTY(BlueprintReadOnly)
	FVector ImpactNormal = FVector::UpVector;

	UPROPERTY(BlueprintReadOnly)
	TObjectPtr<AActor> HitActor = nullptr;
};

/** One entry in a replicated weapon's recoil pattern (degrees). */
USTRUCT(BlueprintType)
struct FPFRecoilStep
{
	GENERATED_BODY()

	UPROPERTY(EditDefaultsOnly, BlueprintReadOnly)
	float Pitch = 1.0f;

	UPROPERTY(EditDefaultsOnly, BlueprintReadOnly)
	float Yaw = 0.0f;
};
